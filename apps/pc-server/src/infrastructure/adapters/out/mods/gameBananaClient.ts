import type { ModSearchResult } from '@artag/contracts';
import type { ModDownloadInfo, ModSearchOutcome, ModSearchQuery } from '../../../../domain/ports/out/ModsPort.js';
import {
  GAME_BANANA_API,
  SEARCH_CACHE_TTL_MS,
  USER_AGENT,
  cleanFileName,
  gameIdOf,
  mapGameBananaResult,
  normalizeName,
  numOrUndefined,
  scoreGameName,
  validateDownloadUrl,
  type ResolvedGameBananaGame,
} from './modUtils.js';

export class GameBananaClient {
  private readonly resolvedGames = new Map<
    string,
    { value: ResolvedGameBananaGame | null; at: number }
  >();

  private async fetchJson(url: string): Promise<unknown> {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw new Error(`GameBanana respondió HTTP ${res.status}`);
    }
    return res.json();
  }

  private async resolveGame(gameName: string): Promise<ResolvedGameBananaGame | null> {
    const key = normalizeName(gameName);
    if (!key) return null;
    const cached = this.resolvedGames.get(key);
    if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL_MS) return cached.value;

    let best: { id: string; name: string; score: number; subs: number } | null = null;
    try {
      const qs = new URLSearchParams({
        _sSearchString: gameName,
        _sModelName: 'Game',
        _nPerpage: '10',
      });
      const data = await this.fetchJson(`${GAME_BANANA_API}/Util/Search/Results?${qs.toString()}`);
      const records = Array.isArray((data as { _aRecords?: unknown[] })._aRecords)
        ? ((data as { _aRecords: unknown[] })._aRecords as Record<string, unknown>[])
        : [];
      for (const rec of records) {
        const id = rec._idRow != null ? String(rec._idRow) : '';
        const name = typeof rec._sName === 'string' ? rec._sName.trim() : '';
        if (!/^\d+$/.test(id) || !name) continue;
        const score = scoreGameName(gameName, name);
        const subs = numOrUndefined(rec._nSubscriberCount) ?? 0;
        if (score < 92) continue;
        if (!best || score > best.score || (score === best.score && subs > best.subs)) {
          best = { id, name, score, subs };
        }
      }
    } catch {
      best = null;
    }
    const value = best ? { id: best.id, name: best.name } : null;
    this.resolvedGames.set(key, { value, at: Date.now() });
    return value;
  }

  async search(params: ModSearchQuery): Promise<ModSearchOutcome> {
    const page = Math.max(1, Math.min(50, Math.floor(params.page ?? 1)));
    const perPage = Math.max(1, Math.min(30, Math.floor(params.perPage ?? 24)));
    const query = String(params.query || '').trim();
    const candidateNames = Array.from(
      new Set(
        [...(Array.isArray(params.aliases) ? params.aliases : []), params.gameName]
          .map((n) => String(n || '').trim())
          .filter(Boolean)
      )
    );
    let resolved: ResolvedGameBananaGame | null = null;
    for (const candidateName of candidateNames) {
      resolved = await this.resolveGame(candidateName);
      if (resolved) break;
    }

    if (!resolved) {
      return {
        results: [],
        globalSearch: false,
        gameUnmatched: true,
      };
    }

    let records: unknown[] = [];
    let fromSubfeed = false;
    if (query) {
      const qs = new URLSearchParams({
        _sSearchString: query,
        _sModelName: 'Mod',
        _nPerpage: String(perPage),
        _nPage: String(page),
        _idGameRow: resolved.id,
      });
      const data = await this.fetchJson(`${GAME_BANANA_API}/Util/Search/Results?${qs.toString()}`);
      records = Array.isArray((data as { _aRecords?: unknown[] })._aRecords)
        ? (data as { _aRecords: unknown[] })._aRecords
        : [];
    } else {
      fromSubfeed = true;
      const data = await this.fetchJson(
        `${GAME_BANANA_API}/Game/${resolved.id}/Subfeed?_nPage=${page}&_sSort=default`
      );
      records = Array.isArray((data as { _aRecords?: unknown[] })._aRecords)
        ? (data as { _aRecords: unknown[] })._aRecords
        : [];
    }

    const seen = new Set<string>();
    const results: ModSearchResult[] = [];
    for (const raw of records) {
      const rec = raw as Record<string, unknown>;
      if (!rec || rec._bHasFiles === false) continue;
      const recordGameId = gameIdOf(rec);
      if (recordGameId) {
        if (recordGameId !== resolved.id) continue;
      } else if (!fromSubfeed) {
        continue;
      }
      const mapped = mapGameBananaResult(raw, resolved.name);
      if (!mapped || seen.has(mapped.id)) continue;
      seen.add(mapped.id);
      results.push(mapped);
      if (results.length >= perPage) break;
    }

    return {
      results,
      resolvedGameId: resolved.id,
      resolvedGameName: resolved.name,
      globalSearch: false,
      gameUnmatched: false,
    };
  }

  async resolveDownload(modId: string): Promise<ModDownloadInfo> {
    if (!/^\d+$/.test(modId)) {
      throw new Error('ID de mod de GameBanana inválido');
    }
    const data = (await this.fetchJson(`${GAME_BANANA_API}/Mod/${modId}/ProfilePage`)) as Record<
      string,
      unknown
    >;
    if (!data || data._idRow == null) {
      throw new Error('No se encontró el mod en GameBanana');
    }
    const files = Array.isArray(data._aFiles)
      ? (data._aFiles as Array<Record<string, unknown>>).filter(
          (f) => f && typeof f._sDownloadUrl === 'string' && f._sDownloadUrl && f._bIsArchived !== true
        )
      : [];
    files.sort((a, b) => Number(b._tsDateAdded || 0) - Number(a._tsDateAdded || 0));

    let downloadUrl = '';
    let fileName = `mod-${modId}.zip`;
    if (files.length > 0) {
      downloadUrl = validateDownloadUrl(String(files[0]._sDownloadUrl));
      fileName = cleanFileName(String(files[0]._sFile || fileName));
    } else if (typeof data._sDownloadUrl === 'string' && data._sDownloadUrl) {
      downloadUrl = validateDownloadUrl(data._sDownloadUrl);
    }
    if (!downloadUrl) {
      throw new Error('Este mod no tiene archivos descargables');
    }
    const submitter = data._aSubmitter as Record<string, unknown> | undefined;
    return {
      source: 'gamebanana',
      modId,
      name: typeof data._sName === 'string' && data._sName.trim() ? data._sName.trim() : `Mod ${modId}`,
      author:
        submitter && typeof submitter._sName === 'string' && submitter._sName.trim()
          ? submitter._sName.trim()
          : undefined,
      version:
        typeof data._sVersion === 'string' && data._sVersion.trim()
          ? data._sVersion.trim()
          : undefined,
      fileName,
      downloadUrl,
      pageUrl:
        typeof data._sProfileUrl === 'string' && data._sProfileUrl.startsWith('https://gamebanana.com/')
          ? data._sProfileUrl
          : `https://gamebanana.com/mods/${modId}`,
    };
  }
}
