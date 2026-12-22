export interface ObjectStorageUsage {
  usedBytes: number;
  objectCount: number;
  available: boolean;
}

export interface ObjectStoragePort {
  ensureBucketWithTtl(ttlDays: number): Promise<boolean>;
  healthCheck(): Promise<boolean>;
  getUsage(): Promise<ObjectStorageUsage>;
  presignPutObject(key: string, contentType: string, expiresSec?: number): string;
  presignGetObject(key: string, downloadFileName: string, expiresSec?: number): string;
  deleteObject(key: string): Promise<boolean>;
}
