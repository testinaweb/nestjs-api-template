import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { toPage } from './page.js';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  PaginationQueryDto,
} from './pagination-query.dto.js';

function parse(query: Record<string, string>) {
  const dto = plainToInstance(PaginationQueryDto, query);
  return { dto, errors: validateSync(dto) };
}

describe('PaginationQueryDto', () => {
  it('defaults to the first page of the default size', () => {
    const { dto, errors } = parse({});
    expect(errors).toHaveLength(0);
    expect(dto).toMatchObject({ page: 1, pageSize: DEFAULT_PAGE_SIZE });
  });

  it('converts query-string numbers', () => {
    const { dto, errors } = parse({ page: '3', pageSize: '10' });
    expect(errors).toHaveLength(0);
    expect(dto).toMatchObject({ page: 3, pageSize: 10 });
  });

  it('turns page and pageSize into skip/take', () => {
    const { dto } = parse({ page: '3', pageSize: '10' });
    expect([dto.skip, dto.take]).toEqual([20, 10]);
  });

  it('rejects page zero', () => {
    expect(parse({ page: '0' }).errors).not.toHaveLength(0);
  });

  it('accepts the maximum page size', () => {
    expect(parse({ pageSize: String(MAX_PAGE_SIZE) }).errors).toHaveLength(0);
  });

  it('rejects a page size above the maximum', () => {
    expect(
      parse({ pageSize: String(MAX_PAGE_SIZE + 1) }).errors,
    ).not.toHaveLength(0);
  });

  it('rejects non-integer values', () => {
    expect(parse({ page: '1.5' }).errors).not.toHaveLength(0);
  });
});

describe('toPage', () => {
  it('rounds the page count up', () => {
    expect(toPage(['a'], 41, { page: 3, pageSize: 20 })).toEqual({
      items: ['a'],
      total: 41,
      page: 3,
      pageSize: 20,
      totalPages: 3,
    });
  });

  it('reports zero pages for an empty result', () => {
    expect(toPage([], 0, { page: 1, pageSize: 20 }).totalPages).toBe(0);
  });
});
