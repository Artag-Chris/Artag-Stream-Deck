import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import type { FileEntry, FileRootEntry } from '@artag/contracts';
import type { FileSystemPort } from '../../../../domain/ports/out/FileSystemPort.js';

const PROTECTED_PREFIXES = [
  'c:\\windows',
  'c:\\program files',
  'c:\\program files (x86)',
  'c:\\programdata',
];

function isProtectedPath(targetPath: string): boolean {
  const norm = path.resolve(targetPath).toLowerCase().replace(/\\+$/, '');
  // Raíz de disco (ej: c:)
  if (/^[a-z]:$/.test(norm)) return true;
  return PROTECTED_PREFIXES.some((p) => norm === p || norm.startsWith(p + '\\'));
}

function sanitizeFileName(name: string): string {
  const clean = name.trim();
  if (!clean || clean === '.' || clean === '..' || /[<>:"/\\|?*]/.test(clean)) {
    throw new Error('Nombre de archivo o carpeta inválido');
  }
  return clean;
}

function runPs(script: string, timeout = 12000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
      { timeout },
      (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || err.message));
        else resolve(stdout.trim());
      }
    );
  });
}

export class WindowsFileSystemAdapter implements FileSystemPort {
  async listRoots(): Promise<FileRootEntry[]> {
    const roots: FileRootEntry[] = [];
    const home = os.homedir();

    const commonFolders: Array<{ label: string; candidates: string[] }> = [
      {
        label: 'Escritorio',
        candidates: [
          path.join(home, 'OneDrive', 'Escritorio'),
          path.join(home, 'OneDrive', 'Desktop'),
          path.join(home, 'Desktop'),
        ],
      },
      { label: 'Descargas', candidates: [path.join(home, 'Downloads')] },
      {
        label: 'Documentos',
        candidates: [
          path.join(home, 'OneDrive', 'Documentos'),
          path.join(home, 'OneDrive', 'Documents'),
          path.join(home, 'Documents'),
        ],
      },
      {
        label: 'Imágenes',
        candidates: [
          path.join(home, 'OneDrive', 'Imágenes'),
          path.join(home, 'Pictures'),
        ],
      },
      { label: 'Videos', candidates: [path.join(home, 'Videos')] },
      { label: 'Música', candidates: [path.join(home, 'Music')] },
    ];

    for (const item of commonFolders) {
      const found = item.candidates.find((c) => fs.existsSync(c));
      if (found) {
        roots.push({ label: item.label, path: found, kind: 'folder' });
      }
    }

    // Detectar unidades locales (C:\, D:\, etc.)
    for (let code = 65; code <= 90; code++) {
      const drive = `${String.fromCharCode(code)}:\\`;
      try {
        if (fs.existsSync(drive)) {
          roots.push({ label: `Disco (${drive.slice(0, 2)})`, path: drive, kind: 'drive' });
        }
      } catch {
        // ignore inaccessible drives
      }
    }

    return roots;
  }

  async listDir(
    dirPath: string
  ): Promise<{ path: string; parent: string | null; entries: FileEntry[] }> {
    const resolved = path.resolve(dirPath);
    const dirents = await fs.promises.readdir(resolved, { withFileTypes: true });
    const entries: FileEntry[] = [];

    for (const d of dirents) {
      const fullPath = path.join(resolved, d.name);
      try {
        const stat = await fs.promises.stat(fullPath);
        entries.push({
          name: d.name,
          path: fullPath,
          isDir: d.isDirectory(),
          size: d.isDirectory() ? 0 : stat.size,
          modifiedAt: stat.mtimeMs,
        });
      } catch {
        // Skip locked system files (pagefile.sys, System Volume Information, etc.)
      }
    }

    entries.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
    });

    const parsed = path.parse(resolved);
    const parent = parsed.root.toLowerCase() === resolved.toLowerCase() ? null : path.dirname(resolved);

    return { path: resolved, parent, entries: entries.slice(0, 250) };
  }

  async mkdir(parentPath: string, name: string): Promise<string> {
    const cleanName = sanitizeFileName(name);
    const target = path.join(path.resolve(parentPath), cleanName);
    await fs.promises.mkdir(target, { recursive: false });
    return target;
  }

  async rename(targetPath: string, newName: string): Promise<string> {
    const resolved = path.resolve(targetPath);
    if (isProtectedPath(resolved)) {
      throw new Error('Ruta protegida del sistema: no se puede renombrar');
    }
    const cleanName = sanitizeFileName(newName);
    const dest = path.join(path.dirname(resolved), cleanName);
    await fs.promises.rename(resolved, dest);
    return dest;
  }

  async move(sourcePath: string, destDir: string): Promise<string> {
    const src = path.resolve(sourcePath);
    if (isProtectedPath(src)) {
      throw new Error('Ruta protegida del sistema: no se puede mover');
    }
    const dest = path.join(path.resolve(destDir), path.basename(src));
    if (src.toLowerCase() === dest.toLowerCase()) return dest;

    try {
      await fs.promises.rename(src, dest);
    } catch (err) {
      // Cross-device move (ej: C:\ -> D:\)
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EXDEV') {
        await fs.promises.cp(src, dest, { recursive: true });
        await fs.promises.rm(src, { recursive: true, force: true });
      } else {
        throw err;
      }
    }
    return dest;
  }

  async copy(sourcePath: string, destDir: string): Promise<string> {
    const src = path.resolve(sourcePath);
    const base = path.basename(src);
    let dest = path.join(path.resolve(destDir), base);
    if (fs.existsSync(dest)) {
      const ext = path.extname(base);
      const stem = path.basename(base, ext);
      dest = path.join(path.resolve(destDir), `${stem} (copia)${ext}`);
    }
    await fs.promises.cp(src, dest, { recursive: true });
    return dest;
  }

  async deleteToRecycleBin(targetPath: string): Promise<void> {
    const resolved = path.resolve(targetPath);
    if (isProtectedPath(resolved)) {
      throw new Error('Ruta protegida del sistema: no se puede eliminar');
    }
    const b64 = Buffer.from(resolved, 'utf8').toString('base64');
    const isDir = fs.existsSync(resolved) && fs.statSync(resolved).isDirectory();
    const ps = `
Add-Type -AssemblyName Microsoft.VisualBasic
$p = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))
${
  isDir
    ? `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin')`
    : `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')`
}
`;
    await runPs(ps);
  }

  async openOnPc(targetPath: string): Promise<void> {
    const resolved = path.resolve(targetPath);
    const b64 = Buffer.from(resolved, 'utf8').toString('base64');
    await runPs(`
$p = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))
Start-Process -FilePath $p
`);
  }
}
