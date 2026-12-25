import type { SteamFriend, SteamFriendStatus } from '@artag/contracts';

function decodeHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export async function fetchSteamFriends(steamId64: string): Promise<SteamFriend[]> {
  const cleanId = steamId64.replace(/[^0-9]/g, '');
  if (!cleanId) return [];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(`https://steamcommunity.com/profiles/${cleanId}/friends/`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return [];

    const html = await res.text();
    const blocks = html.split('class="selectable friend_block_v2 ');
    const friends: SteamFriend[] = [];

    for (let i = 1; i < blocks.length; i++) {
      const chunk = blocks[i].slice(0, 1800);
      const idMatch = chunk.match(/data-steamid="(\d+)"/);
      if (!idMatch) continue;
      const friendId = idMatch[1];

      const status: SteamFriendStatus = chunk.startsWith('persona in-game')
        ? 'in-game'
        : chunk.startsWith('persona online')
          ? 'online'
          : 'offline';

      const avatarMatch = chunk.match(/player_avatar[\s\S]*?<img\s+src="([^"]+)"/i);
      const avatar = avatarMatch ? avatarMatch[1] : '';

      const contentMatch = chunk.match(
        /friend_block_content">([\s\S]*?)<br\s*\/?>[\s\S]*?friend_small_text">([\s\S]*?)<\/span>/i
      );
      const name = contentMatch ? decodeHtml(contentMatch[1]) : `Usuario ${friendId.slice(-4)}`;
      const rawStatusText = contentMatch ? decodeHtml(contentMatch[2]) : '';
      const statusText =
        rawStatusText ||
        (status === 'in-game' ? 'Jugando' : status === 'online' ? 'En línea' : 'Desconectado');

      friends.push({
        steamId64: friendId,
        name,
        avatar,
        status,
        statusText,
      });
    }

    const rank: Record<SteamFriendStatus, number> = { 'in-game': 0, online: 1, offline: 2 };
    return friends.sort((a, b) => {
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      return a.name.localeCompare(b.name);
    });
  } catch {
    return [];
  }
}
