export interface R2RequestConfig {
    onlyIf?: Headers;
    httpMetadata?: Headers;
}

class R2Manager {
    private _r2: R2Bucket;

    constructor(r2: R2Bucket) {
        this._r2 = r2;
    }

    async getObject(key: string, config?: R2RequestConfig): Promise<R2ObjectBody | R2Object | null> {
        try {
            // An unmet precondition returns metadata only, distinct from a missing key.
            return await this._r2.get(key, config);
        } catch {
            console.error('R2 read failed');
            return null;
        }
    }

    async putObject(key: string, value: string | ArrayBuffer | ReadableStream, config?: R2RequestConfig): Promise<boolean> {
        try {
            return await this._r2.put(key, value, config) !== null;
        } catch {
            console.error('R2 write failed');
            return false;
        }
    }

    async deleteObject(key: string): Promise<boolean> {
        try {
            await this._r2.delete(key);
            return true;
        } catch {
            console.error('R2 delete failed');
            return false;
        }
    }
}

export default R2Manager;
