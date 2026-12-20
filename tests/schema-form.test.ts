import { describe, expect, it } from 'vitest';
import {
  buildArgumentsFromForm,
  createInitialFormValues,
  extractSchemaFields,
} from '../src/utils/schema-form';

describe('schema-form', () => {
  const schema = {
    type: 'object',
    properties: {
      query: { type: 'string', description: '业务查询词' },
      limit: { type: 'integer', default: 10, minimum: 1, maximum: 20 },
      dryRun: { type: 'boolean', default: false },
      tags: { type: 'array' },
      meta: { type: 'object' },
    },
    required: ['query'],
  };

  it('extracts fields and initializes defaults accurately', () => {
    const fields = extractSchemaFields(schema);
    expect(fields.map((f) => f.name)).toEqual(['query', 'limit', 'dryRun', 'tags', 'meta']);
    expect(fields[0].required).toBe(true);
    expect(fields[1].required).toBe(false);

    const defaults = createInitialFormValues(fields);
    expect(defaults).toEqual({
      query: '',
      limit: '10',
      dryRun: false,
      tags: '',
      meta: '',
    });
  });

  it('validates required fields and converts typed values', () => {
    const fields = extractSchemaFields(schema);

    const missing = buildArgumentsFromForm(fields, { query: '   ', limit: '5', dryRun: false });
    expect(missing.ok).toBe(false);

    const badInt = buildArgumentsFromForm(fields, { query: '扫描', limit: '1.5', dryRun: false });
    expect(badInt.ok).toBe(false);

    const ok = buildArgumentsFromForm(fields, {
      query: 'nmap 渗透扫描',
      limit: '5',
      dryRun: true,
      tags: '["sec","scan"]',
      meta: '{"env":"intranet"}',
    });
    expect(ok).toEqual({
      ok: true,
      args: {
        query: 'nmap 渗透扫描',
        limit: 5,
        dryRun: true,
        tags: ['sec', 'scan'],
        meta: { env: 'intranet' },
      },
    });
  });
});
