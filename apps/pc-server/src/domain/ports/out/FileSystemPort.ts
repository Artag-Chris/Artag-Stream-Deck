import type { FileEntry, FileRootEntry } from '@artag/contracts';

export interface FileSystemPort {
  listRoots(): Promise<FileRootEntry[]>;
  listDir(dirPath: string): Promise<{ path: string; parent: string | null; entries: FileEntry[] }>;
  mkdir(parentPath: string, name: string): Promise<string>;
  rename(targetPath: string, newName: string): Promise<string>;
  move(sourcePath: string, destDir: string): Promise<string>;
  copy(sourcePath: string, destDir: string): Promise<string>;
  deleteToRecycleBin(targetPath: string): Promise<void>;
  openOnPc(targetPath: string): Promise<void>;
}
