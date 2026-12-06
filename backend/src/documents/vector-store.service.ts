import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import * as lancedb from '@lancedb/lancedb';
import * as path from 'node:path';
import * as fs from 'node:fs';

export interface VectorChunkRecord {
  [key: string]: unknown;
  id: string;
  documentId: string;
  documentName: string;
  page: number;
  text: string;
  vector: number[];
}

export interface VectorSearchResult {
  id: string;
  documentId: string;
  documentName: string;
  page: number;
  text: string;
  distance: number;
}

/**
 * Native embedded LanceDB vector store (`data/lancedb`) managing 768-dimensional
 * document chunk embeddings and ANN similarity search.
 */
@Injectable()
export class VectorStoreService implements OnModuleInit {
  private readonly logger = new Logger(VectorStoreService.name);
  private db: lancedb.Connection | null = null;
  private readonly tableName = 'document_chunks';
  private readonly lancePath = path.resolve(process.cwd(), 'data', 'lancedb');

  /** Connects to (or creates) the on-disk LanceDB directory on module startup. */
  async onModuleInit() {
    if (!fs.existsSync(this.lancePath)) {
      fs.mkdirSync(this.lancePath, { recursive: true });
    }
    this.db = await lancedb.connect(this.lancePath);
    this.logger.log(`LanceDB Vector Store initialized at ${this.lancePath}`);
  }

  /** Opens the `document_chunks` table if it has been created, otherwise returns `null`. */
  private async getTable(): Promise<lancedb.Table | null> {
    if (!this.db) return null;
    const tableNames = await this.db.tableNames();
    if (tableNames.includes(this.tableName)) {
      return this.db.openTable(this.tableName);
    }
    return null;
  }

  /** Inserts embedded chunk records into LanceDB, creating the table on first write. */
  async addChunks(records: VectorChunkRecord[]): Promise<void> {
    if (!this.db || records.length === 0) return;

    const table = await this.getTable();
    if (table) {
      await table.add(records);
    } else {
      await this.db.createTable(this.tableName, records);
    }
    this.logger.log(`Indexed ${records.length} vector embeddings into LanceDB`);
  }

  /** Performs an approximate nearest-neighbor vector search and returns the top `limit` chunks. */
  async search(queryVector: number[], limit = 3): Promise<VectorSearchResult[]> {
    const table = await this.getTable();
    if (!table) return [];

    try {
      const results = await table.vectorSearch(queryVector).limit(limit).toArray();
      return results.map((r: any) => ({
        id: String(r.id),
        documentId: String(r.documentId),
        documentName: String(r.documentName),
        page: Number(r.page),
        text: String(r.text),
        distance: Number(r._distance ?? 0),
      }));
    } catch (err: any) {
      this.logger.error(`Vector search error in LanceDB: ${err.message}`);
      return [];
    }
  }

  /** Returns chunks belonging to a specific document (ranked by vector similarity if `queryVector` is provided). */
  async getChunksByDocumentId(
    documentId: string,
    queryVector?: number[],
    limit = 12,
  ): Promise<VectorSearchResult[]> {
    const table = await this.getTable();
    if (!table) return [];
    const safeId = documentId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeId) return [];

    try {
      const results = queryVector
        ? await table
            .vectorSearch(queryVector)
            .where(`documentId = '${safeId}'`)
            .limit(limit)
            .toArray()
        : await table.query().where(`documentId = '${safeId}'`).limit(limit).toArray();

      return results.map((r: any) => ({
        id: String(r.id),
        documentId: String(r.documentId),
        documentName: String(r.documentName),
        page: Number(r.page),
        text: String(r.text),
        distance: typeof r._distance === 'number' ? Number(r._distance) : 0.2,
      }));
    } catch (err: any) {
      this.logger.error(`Error fetching chunks for ${safeId}: ${err.message}`);
      return [];
    }
  }

  /** Deletes all vector chunks belonging to a given document ID. */
  async deleteByDocumentId(documentId: string): Promise<void> {
    const table = await this.getTable();
    if (!table) return;

    try {
      await table.delete(`documentId = '${documentId}'`);
      this.logger.log(`Deleted vectors for documentId: ${documentId} from LanceDB`);
    } catch (err: any) {
      this.logger.error(`Error deleting vectors from LanceDB: ${err.message}`);
    }
  }

  /** Returns the total number of vector chunks currently stored in LanceDB. */
  async getChunkCount(): Promise<number> {
    const table = await this.getTable();
    if (!table) return 0;
    try {
      return await table.countRows();
    } catch {
      return 0;
    }
  }
}
