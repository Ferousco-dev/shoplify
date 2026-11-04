import { Pool, types } from "pg";

// timestamptz comes back as an ISO string with its FULL microsecond precision,
// the way Supabase returned it. pg's default is a JS Date, which keeps only
// milliseconds, so a value read and sent back no longer equals the stored one:
// updateAttrs' compare-and-swap (`updated_at = <what I read>`) then never
// matched a row stamped by the database, and every Setup save failed with
// "it was being updated by something else".
types.setTypeParser(1184, (s: string) => s.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"));
import { uploadToR2, deleteFromR2 } from "./storage/r2";

let pool: Pool | null = null;

export function getDbPool(): Pool {
  if (pool) return pool;

  const connectionString =
    process.env.DATABASE_URL_POOLED ||
    process.env.DATABASE_URL ||
    process.env.NEON_DATABASE_URL;

  const cleanUrl = (connectionString || "")
    .replace(/^postgresql\+asyncpg:\/\//, "postgresql://")
    .replace(/^postgresql\+psycopg2:\/\//, "postgresql://");

  if (!cleanUrl) {
    throw new Error("DATABASE_URL is not set for Neon Postgres.");
  }

  pool = new Pool({
    connectionString: cleanUrl,
    ssl: { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 30000,
  });
  // Neon closes idle connections (compute suspend, pooler recycling). pg emits
  // that as an 'error' on the POOL, and with no listener Node treats it as
  // unhandled and kills the process - a push in flight died with it. The pool
  // already discards the dead client; this only stops the crash.
  pool.on("error", (err) => {
    console.warn(`[neon-db] idle connection dropped: ${err.message}`);
  });
  return pool;
}

const CONNECTION_LOST =
  /connection terminated|ECONNRESET|EPIPE|ETIMEDOUT|Connection terminated unexpectedly|terminating connection|server closed the connection/i;

/**
 * A query on a connection Neon has already dropped fails at once with a
 * connection error. Retry those once on a fresh connection. Inserts are not
 * retried: if the first attempt committed before the socket died, a retry
 * would write a duplicate row.
 */
function retryingDb(db: Pool, retry: boolean): Pick<Pool, "query"> {
  return {
    query: (async (sql: string, params?: unknown[]) => {
      try {
        return await db.query(sql, params);
      } catch (err: any) {
        if (!retry || !CONNECTION_LOST.test(`${err?.message ?? ""} ${err?.code ?? ""}`)) throw err;
        console.warn(`[neon-db] connection lost (${err.message}), retrying once`);
        return await db.query(sql, params);
      }
    }) as Pool["query"],
  };
}

export interface QueryFilter {
  type: "eq" | "neq" | "in" | "is" | "not" | "gt" | "gte" | "lt" | "lte" | "like" | "ilike" | "or";
  column?: string;
  value?: unknown;
  op?: string;
  raw?: string;
}

export interface QueryOrder {
  column: string;
  ascending: boolean;
}

export class NeonQueryBuilder {
  private tableName: string;
  private action: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  private selectCols: string = "*";
  private countMode?: "exact";
  private headOnly: boolean = false;
  private filters: QueryFilter[] = [];
  private orders: QueryOrder[] = [];
  private limitCount?: number;
  private offsetCount?: number;
  private insertData?: Record<string, unknown> | Array<Record<string, unknown>>;
  private updateData?: Record<string, unknown>;
  private onConflictCol?: string;
  private singleResult: boolean = false;
  private maybeSingleResult: boolean = false;

  constructor(table: string) {
    this.tableName = table;
  }

  select(columns: string = "*", options?: { count?: "exact"; head?: boolean }) {
    if (
      this.action !== "insert" &&
      this.action !== "upsert" &&
      this.action !== "update" &&
      this.action !== "delete"
    ) {
      this.action = "select";
    }
    this.selectCols = columns;
    if (options?.count) this.countMode = options.count;
    if (options?.head) this.headOnly = options.head;
    return this;
  }

  insert(data: Record<string, unknown> | Array<Record<string, unknown>>) {
    this.action = "insert";
    this.insertData = data;
    return this;
  }

  upsert(
    data: Record<string, unknown> | Array<Record<string, unknown>>,
    options?: { onConflict?: string }
  ) {
    this.action = "upsert";
    this.insertData = data;
    if (options?.onConflict) this.onConflictCol = options.onConflict;
    return this;
  }

  update(data: Record<string, unknown>) {
    this.action = "update";
    this.updateData = data;
    return this;
  }

  delete() {
    this.action = "delete";
    return this;
  }

  eq(column: string, value: unknown) {
    this.filters.push({ type: "eq", column, value });
    return this;
  }

  neq(column: string, value: unknown) {
    this.filters.push({ type: "neq", column, value });
    return this;
  }

  in(column: string, values: unknown[]) {
    this.filters.push({ type: "in", column, value: values });
    return this;
  }

  is(column: string, value: unknown) {
    this.filters.push({ type: "is", column, value });
    return this;
  }

  not(column: string, op: string, value: unknown) {
    this.filters.push({ type: "not", column, op, value });
    return this;
  }

  gt(column: string, value: unknown) {
    this.filters.push({ type: "gt", column, value });
    return this;
  }

  gte(column: string, value: unknown) {
    this.filters.push({ type: "gte", column, value });
    return this;
  }

  lt(column: string, value: unknown) {
    this.filters.push({ type: "lt", column, value });
    return this;
  }

  lte(column: string, value: unknown) {
    this.filters.push({ type: "lte", column, value });
    return this;
  }

  like(column: string, value: string) {
    this.filters.push({ type: "like", column, value });
    return this;
  }

  ilike(column: string, value: string) {
    this.filters.push({ type: "ilike", column, value });
    return this;
  }

  or(expression: string) {
    this.filters.push({ type: "or", raw: expression });
    return this;
  }

  order(column: string, options?: { ascending?: boolean }) {
    this.orders.push({
      column,
      ascending: options?.ascending !== false,
    });
    return this;
  }

  limit(count: number) {
    this.limitCount = count;
    return this;
  }

  range(from: number, to: number) {
    this.offsetCount = from;
    this.limitCount = to - from + 1;
    return this;
  }

  single() {
    this.singleResult = true;
    this.limitCount = 1;
    return this;
  }

  maybeSingle() {
    this.maybeSingleResult = true;
    this.limitCount = 1;
    return this;
  }

  private buildWhereClause(params: unknown[]): string {
    if (this.filters.length === 0) return "";
    const clauses: string[] = [];

    for (const f of this.filters) {
      if (f.type === "or" && f.raw) {
        const orClauses: string[] = [];
        const parts = f.raw.split(",");
        for (const part of parts) {
          const match = part.trim().match(/^([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)\.(.*)$/);
          if (!match) continue;
          const [, colName, op, rawVal] = match;
          const col = colName.includes(".") ? colName : `"${colName}"`;
          if (op === "is" && rawVal === "null") {
            orClauses.push(`${col} IS NULL`);
          } else if (op === "is" && rawVal === "not.null") {
            orClauses.push(`${col} IS NOT NULL`);
          } else if (op === "is" && rawVal === "true") {
            orClauses.push(`${col} IS TRUE`);
          } else if (op === "is" && rawVal === "false") {
            orClauses.push(`${col} IS FALSE`);
          } else if (op === "eq") {
            params.push(rawVal === "null" ? null : rawVal === "false" ? false : rawVal === "true" ? true : rawVal);
            orClauses.push(`${col} = $${params.length}`);
          } else if (op === "neq") {
            params.push(rawVal === "null" ? null : rawVal === "false" ? false : rawVal === "true" ? true : rawVal);
            orClauses.push(`${col} != $${params.length}`);
          } else if (op === "lt") {
            params.push(rawVal);
            orClauses.push(`${col} < $${params.length}`);
          } else if (op === "lte") {
            params.push(rawVal);
            orClauses.push(`${col} <= $${params.length}`);
          } else if (op === "gt") {
            params.push(rawVal);
            orClauses.push(`${col} > $${params.length}`);
          } else if (op === "gte") {
            params.push(rawVal);
            orClauses.push(`${col} >= $${params.length}`);
          }
        }
        if (orClauses.length > 0) {
          clauses.push(`(${orClauses.join(" OR ")})`);
        }
        continue;
      }

      if (!f.column) continue;
      const col = f.column.includes(".") ? f.column : `"${f.column}"`;
      if (f.type === "eq") {
        params.push(f.value);
        clauses.push(`${col} = $${params.length}`);
      } else if (f.type === "neq") {
        params.push(f.value);
        clauses.push(`${col} != $${params.length}`);
      } else if (f.type === "in") {
        const arr = Array.isArray(f.value) ? f.value : [f.value];
        if (arr.length === 0) {
          clauses.push("1=0");
        } else {
          params.push(arr);
          clauses.push(`${col} = ANY($${params.length})`);
        }
      } else if (f.type === "is") {
        if (f.value === null) {
          clauses.push(`${col} IS NULL`);
        } else if (f.value === true) {
          clauses.push(`${col} IS TRUE`);
        } else if (f.value === false) {
          clauses.push(`${col} IS FALSE`);
        } else {
          params.push(f.value);
          clauses.push(`${col} = $${params.length}`);
        }
      } else if (f.type === "not") {
        if (f.op === "is" && f.value === null) {
          clauses.push(`${col} IS NOT NULL`);
        } else {
          params.push(f.value);
          clauses.push(`NOT (${col} = $${params.length})`);
        }
      } else if (f.type === "gt") {
        params.push(f.value);
        clauses.push(`${col} > $${params.length}`);
      } else if (f.type === "gte") {
        params.push(f.value);
        clauses.push(`${col} >= $${params.length}`);
      } else if (f.type === "lt") {
        params.push(f.value);
        clauses.push(`${col} < $${params.length}`);
      } else if (f.type === "lte") {
        params.push(f.value);
        clauses.push(`${col} <= $${params.length}`);
      } else if (f.type === "like") {
        params.push(f.value);
        clauses.push(`${col} LIKE $${params.length}`);
      } else if (f.type === "ilike") {
        params.push(f.value);
        clauses.push(`${col} ILIKE $${params.length}`);
      }
    }

    return " WHERE " + clauses.join(" AND ");
  }

  async execute(): Promise<{ data: any; error: any; count?: number | null; status?: number }> {
    const db = retryingDb(getDbPool(), this.action !== "insert");
    const params: unknown[] = [];

    try {
      if (this.action === "select") {
        // Special case: joined stats query
        if (this.tableName === "product_assets" && this.selectCols.includes("products!inner")) {
          const storeIdFilter = this.filters.find((f) => f.column === "products.store_id");
          const kindFilter = this.filters.find((f) => f.column === "kind");
          const queryParams: unknown[] = [];
          let sql = `
            SELECT count(*)::int as count 
            FROM public.product_assets pa 
            JOIN public.products p ON pa.product_id = p.id
            WHERE 1=1
          `;
          if (storeIdFilter) {
            queryParams.push(storeIdFilter.value);
            sql += ` AND p.store_id = $${queryParams.length}`;
          }
          if (kindFilter) {
            queryParams.push(kindFilter.value);
            sql += ` AND pa.kind = $${queryParams.length}`;
          }
          const res = await db.query(sql, queryParams);
          const count = res.rows[0]?.count ?? 0;
          return { data: this.headOnly ? [] : null, error: null, count, status: 200 };
        }

        // Special case: product_assets join on products
        const hasAssetJoin = this.selectCols.includes("product_assets(");
        let cleanSelectCols = this.selectCols;
        if (hasAssetJoin) {
          cleanSelectCols = this.selectCols.replace(/,?\s*product_assets\([^)]+\)/g, "").trim();
          if (!cleanSelectCols) cleanSelectCols = "*";
        }

        let count: number | null = null;
        if (this.countMode === "exact") {
          const countParams: unknown[] = [];
          const countWhere = this.buildWhereClause(countParams);
          const countRes = await db.query(
            `SELECT count(*)::int as count FROM public."${this.tableName}" ${countWhere}`,
            countParams
          );
          count = countRes.rows[0]?.count ?? 0;
          if (this.headOnly) {
            return { data: [], error: null, count, status: 200 };
          }
        }

        let sql = `SELECT ${cleanSelectCols} FROM public."${this.tableName}"`;
        sql += this.buildWhereClause(params);

        if (this.orders.length > 0) {
          const orderClauses = this.orders.map(
            (o) => `"${o.column}" ${o.ascending ? "ASC" : "DESC"}`
          );
          sql += ` ORDER BY ${orderClauses.join(", ")}`;
        }

        if (typeof this.limitCount === "number") {
          sql += ` LIMIT ${this.limitCount}`;
        }
        if (typeof this.offsetCount === "number") {
          sql += ` OFFSET ${this.offsetCount}`;
        }

        const res = await db.query(sql, params);
        let rows = res.rows;

        // If asset join was requested, fetch attached assets
        if (hasAssetJoin && rows.length > 0) {
          const productIds = rows.map((r: any) => r.id).filter(Boolean);
          if (productIds.length > 0) {
            const assetRes = await db.query(
              `SELECT id, product_id, public_url, kind, slot, meta FROM public.product_assets WHERE product_id = ANY($1)`,
              [productIds]
            );
            const assetMap = new Map<string, any[]>();
            for (const a of assetRes.rows) {
              if (!assetMap.has(a.product_id)) assetMap.set(a.product_id, []);
              assetMap.get(a.product_id)!.push(a);
            }
            rows = rows.map((r: any) => ({
              ...r,
              product_assets: assetMap.get(r.id) || [],
            }));
          }
        }

        if (this.singleResult) {
          if (rows.length === 0) {
            return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" }, status: 406 };
          }
          return { data: rows[0], error: null, count, status: 200 };
        }

        if (this.maybeSingleResult) {
          return { data: rows[0] || null, error: null, count, status: 200 };
        }

        return { data: rows, error: null, count, status: 200 };
      }

      if (this.action === "insert") {
        const items = Array.isArray(this.insertData) ? this.insertData : [this.insertData!];
        if (items.length === 0) return { data: [], error: null, status: 201 };

        const allKeys = Array.from(new Set(items.flatMap((item) => Object.keys(item))));
        const colNames = allKeys.map((k) => `"${k}"`).join(", ");

        const valueRows: string[] = [];
        for (const item of items) {
          const rowPlaceholders: string[] = [];
          for (const k of allKeys) {
            params.push(item[k] !== undefined ? item[k] : null);
            rowPlaceholders.push(`$${params.length}`);
          }
          valueRows.push(`(${rowPlaceholders.join(", ")})`);
        }

        const sql = `
          INSERT INTO public."${this.tableName}" (${colNames})
          VALUES ${valueRows.join(", ")}
          RETURNING ${this.selectCols || "*"}
        `;

        const res = await db.query(sql, params);
        if (this.singleResult || this.maybeSingleResult) {
          return { data: res.rows[0] || null, error: null, status: 201 };
        }
        return { data: Array.isArray(this.insertData) ? res.rows : res.rows[0], error: null, status: 201 };
      }

      if (this.action === "upsert") {
        const items = Array.isArray(this.insertData) ? this.insertData : [this.insertData!];
        if (items.length === 0) return { data: [], error: null, status: 201 };

        const allKeys = Array.from(new Set(items.flatMap((item) => Object.keys(item))));
        const colNames = allKeys.map((k) => `"${k}"`).join(", ");

        const valueRows: string[] = [];
        for (const item of items) {
          const rowPlaceholders: string[] = [];
          for (const k of allKeys) {
            params.push(item[k] !== undefined ? item[k] : null);
            rowPlaceholders.push(`$${params.length}`);
          }
          valueRows.push(`(${rowPlaceholders.join(", ")})`);
        }

        const conflictTarget = this.onConflictCol
          ? this.onConflictCol
              .split(",")
              .map((c) => `"${c.trim()}"`)
              .join(", ")
          : '"id"';

        const updateAssignments = allKeys
          .filter((k) => !conflictTarget.includes(`"${k}"`))
          .map((k) => `"${k}" = EXCLUDED."${k}"`)
          .join(", ");

        const conflictAction = updateAssignments.length > 0
          ? `DO UPDATE SET ${updateAssignments}`
          : "DO NOTHING";

        const sql = `
          INSERT INTO public."${this.tableName}" (${colNames})
          VALUES ${valueRows.join(", ")}
          ON CONFLICT (${conflictTarget})
          ${conflictAction}
          RETURNING ${this.selectCols || "*"}
        `;

        const res = await db.query(sql, params);
        if (this.singleResult || this.maybeSingleResult) {
          return { data: res.rows[0] || null, error: null, status: 201 };
        }
        return { data: Array.isArray(this.insertData) ? res.rows : res.rows[0], error: null, status: 201 };
      }

      if (this.action === "update") {
        const data = this.updateData || {};
        const entries = Object.entries(data);
        if (entries.length === 0) return { data: null, error: null, status: 200 };

        const setClauses: string[] = [];
        for (const [k, v] of entries) {
          params.push(v);
          setClauses.push(`"${k}" = $${params.length}`);
        }

        let sql = `UPDATE public."${this.tableName}" SET ${setClauses.join(", ")}`;
        sql += this.buildWhereClause(params);
        sql += ` RETURNING *`;

        const res = await db.query(sql, params);
        if (this.singleResult || this.maybeSingleResult) {
          return { data: res.rows[0] || null, error: null, status: 200 };
        }
        return { data: res.rows, error: null, status: 200 };
      }

      if (this.action === "delete") {
        let sql = `DELETE FROM public."${this.tableName}"`;
        sql += this.buildWhereClause(params);
        sql += ` RETURNING *`;

        const res = await db.query(sql, params);
        return { data: res.rows, error: null, status: 200 };
      }

      return { data: null, error: new Error(`Unknown action: ${this.action}`), status: 500 };
    } catch (err: any) {
      console.error(`[neon-db] Query failed on ${this.tableName}:`, err.message);
      return { data: null, error: { message: err.message, code: err.code }, status: 500 };
    }
  }

  // Makes NeonQueryBuilder thenable so `await supabaseAdmin.from(...)...` works directly
  then<TResult1 = any, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: any; count?: number | null; status?: number }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

// Storage wrapper delegating directly to Cloudflare R2
const storageProxy = {
  from(bucket: string = "shopify-ai") {
    return {
      async upload(path: string, body: Buffer | Uint8Array, options?: { contentType?: string }) {
        try {
          const contentType = options?.contentType || "image/png";
          const res = await uploadToR2(path, Buffer.from(body), contentType);
          return { data: { path: res.key }, error: null };
        } catch (err: any) {
          return { data: null, error: { message: err.message } };
        }
      },
      getPublicUrl(path: string) {
        const publicBase = (process.env.R2_PUBLIC_URL || "").replace(/\/+$/, "");
        const cleanPath = path.replace(/^\/+/, "");
        return { data: { publicUrl: `${publicBase}/${cleanPath}` } };
      },
      async remove(paths: string[]) {
        try {
          for (const p of paths) {
            await deleteFromR2(p);
          }
          return { data: paths, error: null };
        } catch (err: any) {
          return { data: null, error: { message: err.message } };
        }
      },
      async list(path: string = "", _options?: { limit?: number }) {
        return { data: [], error: null };
      },
    };
  },
};

/**
 * Drop-in supabaseAdmin replacement connecting directly to Neon PostgreSQL & Cloudflare R2.
 */
export const neonAdmin = {
  from(table: string) {
    return new NeonQueryBuilder(table);
  },
  storage: storageProxy,
};
