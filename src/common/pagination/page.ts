import type { PaginationQueryDto } from './pagination-query.dto.js';

/** The response shape of every paginated list endpoint. */
export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

/**
 * Builds a `Page` from a TypeORM `findAndCount` result:
 *
 * ```ts
 * const [items, total] = await repo.findAndCount({ skip: query.skip, take: query.take });
 * return toPage(items, total, query);
 * ```
 */
export function toPage<T>(
  items: T[],
  total: number,
  query: Pick<PaginationQueryDto, 'page' | 'pageSize'>,
): Page<T> {
  return {
    items,
    total,
    page: query.page,
    pageSize: query.pageSize,
    totalPages: Math.ceil(total / query.pageSize),
  };
}
