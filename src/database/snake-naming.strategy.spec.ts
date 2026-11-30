import type { NamingStrategyInterface } from 'typeorm';
import { SnakeNamingStrategy } from './snake-naming.strategy.js';

describe('SnakeNamingStrategy', () => {
  // Typed as the interface TypeORM calls it through, so call shapes match runtime.
  const strategy: NamingStrategyInterface = new SnakeNamingStrategy();

  it('snake_cases class names into table names', () => {
    expect(strategy.tableName('UserProfile', undefined)).toBe('user_profile');
  });

  it('keeps an explicit table name untouched', () => {
    expect(strategy.tableName('UserProfile', 'profiles')).toBe('profiles');
  });

  it('snake_cases property names into column names', () => {
    expect(strategy.columnName('createdAt', undefined, [])).toBe('created_at');
  });

  it('keeps an explicit column name untouched', () => {
    expect(strategy.columnName('createdAt', 'inserted_on', [])).toBe(
      'inserted_on',
    );
  });

  it('prefixes embedded columns with the snake_cased embed path', () => {
    expect(strategy.columnName('zipCode', undefined, ['homeAddress'])).toBe(
      'home_address_zip_code',
    );
  });

  it('splits consecutive capitals the same way TypeORM does', () => {
    expect(strategy.tableName('HTTPRequestLog', undefined)).toBe(
      'http_request_log',
    );
  });

  it('builds join column names from relation and referenced column', () => {
    expect(strategy.joinColumnName('ownerUser', 'id')).toBe('owner_user_id');
  });

  it('builds join table names from both tables and the owning property', () => {
    expect(strategy.joinTableName('post', 'tag', 'relatedTags', 'posts')).toBe(
      'post_related_tags_tag',
    );
  });

  it('builds join table column names', () => {
    expect(strategy.joinTableColumnName('post', 'id', undefined)).toBe(
      'post_id',
    );
  });
});
