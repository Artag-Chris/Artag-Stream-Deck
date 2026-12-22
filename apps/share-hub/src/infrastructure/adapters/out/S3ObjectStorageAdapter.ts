import crypto from 'node:crypto';
import type {
  ObjectStoragePort,
  ObjectStorageUsage,
} from '../../../domain/ports/out/ObjectStoragePort.js';

export interface S3StorageConfig {
  endpoint: string;
  publicEndpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/**
 * Lightweight zero-dependency S3 SigV4 adapter using native Node fetch + crypto.
 * Avoids pulling @aws-sdk/client-s3 onto memory-constrained VMs.
 */
export class S3ObjectStorageAdapter implements ObjectStoragePort {
  private readonly endpointUrl: URL;
  private readonly publicEndpointUrl: URL;
  private readonly region: string;
  private readonly bucket: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;

  constructor(config: S3StorageConfig) {
    this.endpointUrl = new URL(config.endpoint.replace(/\/$/, ''));
    this.publicEndpointUrl = new URL(
      (config.publicEndpoint || config.endpoint).replace(/\/$/, ''),
    );
    this.region = config.region || 'us-east-1';
    this.bucket = config.bucket;
    this.accessKeyId = config.accessKeyId;
    this.secretAccessKey = config.secretAccessKey;
  }

  async ensureBucketWithTtl(ttlDays: number): Promise<boolean> {
    try {
      const head = await this.signedFetch('HEAD', `/${this.bucket}`);
      if (!head.ok) {
        const create = await this.signedFetch('PUT', `/${this.bucket}`);
        if (!create.ok && create.status !== 409) {
          console.error('[share-hub] Create bucket failed:', create.status, await create.text());
          return false;
        }
      }

      // Apply 4-day expiration lifecycle rule (best effort — some S3 clones ignore/limit XML schema)
      const xml =
        `<?xml version="1.0" encoding="UTF-8"?>` +
        `<LifecycleConfiguration><Rule>` +
        `<ID>artag-share-ttl-${ttlDays}d</ID>` +
        `<Status>Enabled</Status>` +
        `<Filter><Prefix></Prefix></Filter>` +
        `<Expiration><Days>${ttlDays}</Days></Expiration>` +
        `</Rule></LifecycleConfiguration>`;
      const md5 = crypto.createHash('md5').update(xml).digest('base64');
      const lc = await this.signedFetch('PUT', `/${this.bucket}`, 'lifecycle=', xml, {
        'Content-Type': 'application/xml',
        'Content-MD5': md5,
      });
      if (!lc.ok) {
        console.warn('[share-hub] Bucket lifecycle rule skipped:', lc.status);
      }
      return true;
    } catch (err) {
      console.error('[share-hub] ensureBucketWithTtl failed:', (err as Error).message);
      return false;
    }
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await this.signedFetch('HEAD', `/${this.bucket}`);
      return res.ok;
    } catch {
      return false;
    }
  }

  async getUsage(): Promise<ObjectStorageUsage> {
    try {
      let usedBytes = 0;
      let objectCount = 0;
      let continuationToken = '';

      for (let page = 0; page < 50; page++) {
        const params = new URLSearchParams({ 'list-type': '2' });
        if (continuationToken) params.set('continuation-token', continuationToken);
        const res = await this.signedFetch('GET', `/${this.bucket}`, params.toString());
        if (!res.ok) return { usedBytes: 0, objectCount: 0, available: false };
        const xml = await res.text();

        const sizes = xml.matchAll(/<Size>(\d+)<\/Size>/g);
        for (const m of sizes) {
          usedBytes += Number(m[1] ?? 0);
          objectCount += 1;
        }
        const truncated = /<IsTruncated>true<\/IsTruncated>/i.test(xml);
        const nextMatch = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml);
        if (!truncated || !nextMatch) break;
        continuationToken = decodeXml(nextMatch[1]!);
      }

      return { usedBytes, objectCount, available: true };
    } catch {
      return { usedBytes: 0, objectCount: 0, available: false };
    }
  }

  presignPutObject(key: string, _contentType: string, expiresSec = 3600): string {
    return this.presign('PUT', key, expiresSec);
  }

  presignGetObject(key: string, _downloadFileName: string, expiresSec = 3600): string {
    return this.presign('GET', key, expiresSec);
  }

  async deleteObject(key: string): Promise<boolean> {
    try {
      const canonicalPath = `/${this.bucket}/${encodeS3Path(key)}`;
      const res = await this.signedFetch('DELETE', canonicalPath);
      return res.ok || res.status === 204 || res.status === 404;
    } catch {
      return false;
    }
  }

  private presign(
    method: 'GET' | 'PUT',
    key: string,
    expiresSec: number,
    extraQuery?: Record<string, string>,
  ): string {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const canonicalPath = `/${this.bucket}/${encodeS3Path(key)}`;
    const host = this.publicEndpointUrl.host;

    const params: Record<string, string> = {
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': `${this.accessKeyId}/${credentialScope}`,
      'X-Amz-Date': amzDate,
      'X-Amz-Expires': String(Math.max(60, Math.min(86400, Math.round(expiresSec)))),
      'X-Amz-SignedHeaders': 'host',
      ...(extraQuery ?? {}),
    };

    const canonicalQuery = Object.entries(params)
      .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)] as const)
      .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])))
      .map(([k, v]) => `${k}=${v}`)
      .join('&');

    const canonicalRequest = [
      method,
      canonicalPath,
      canonicalQuery,
      `host:${host}\n`,
      'host',
      'UNSIGNED-PAYLOAD',
    ].join('\n');

    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmac(`AWS4${this.secretAccessKey}`, dateStamp);
    const kRegion = hmac(kDate, this.region);
    const kService = hmac(kRegion, 's3');
    const kSigning = hmac(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

    return `${this.publicEndpointUrl.origin}${canonicalPath}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  }

  private async signedFetch(
    method: string,
    canonicalPath: string,
    rawQuery = '',
    body?: string,
    extraHeaders?: Record<string, string>,
  ): Promise<Response> {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex(body ?? '');
    const host = this.endpointUrl.host;

    const canonicalQuery = normalizeQuery(rawQuery);
    const headers: Record<string, string> = {
      host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      ...(extraHeaders ?? {}),
    };

    const sortedKeys = Object.keys(headers)
      .map((k) => k.toLowerCase())
      .sort();
    const lowerMap: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) lowerMap[k.toLowerCase()] = v.trim();

    const canonicalHeaders = sortedKeys.map((k) => `${k}:${lowerMap[k]}\n`).join('');
    const signedHeaders = sortedKeys.join(';');
    const canonicalRequest = [
      method,
      canonicalPath,
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmac(`AWS4${this.secretAccessKey}`, dateStamp);
    const kRegion = hmac(kDate, this.region);
    const kService = hmac(kRegion, 's3');
    const kSigning = hmac(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

    const authHeader =
      `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const url = `${this.endpointUrl.origin}${canonicalPath}${canonicalQuery ? `?${canonicalQuery}` : ''}`;
    const reqHeaders: Record<string, string> = {
      ...lowerMap,
      authorization: authHeader,
    };
    delete reqHeaders.host;

    return fetch(url, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? body : undefined,
      signal: AbortSignal.timeout(5000),
    });
  }
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function hmac(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function normalizeQuery(rawQuery: string): string {
  if (!rawQuery) return '';
  return rawQuery
    .split('&')
    .filter(Boolean)
    .map((part) => {
      const idx = part.indexOf('=');
      if (idx === -1) return [encodeRfc3986(part), ''] as const;
      return [
        encodeRfc3986(decodeURIComponent(part.slice(0, idx))),
        encodeRfc3986(decodeURIComponent(part.slice(idx + 1))),
      ] as const;
    })
    .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeS3Path(key: string): string {
  return key
    .split('/')
    .map((seg) => encodeRfc3986(seg))
    .join('/');
}

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}
