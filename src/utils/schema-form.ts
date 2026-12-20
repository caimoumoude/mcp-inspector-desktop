export interface SchemaField {
  name: string;
  type: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'unknown';
  description?: string;
  required: boolean;
  defaultValue?: unknown;
  enumValues?: unknown[];
  minimum?: number;
  maximum?: number;
}

export function extractSchemaFields(inputSchema: Record<string, unknown> | undefined): SchemaField[] {
  if (!inputSchema || typeof inputSchema !== 'object') {
    return [];
  }
  const properties = inputSchema.properties;
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) {
    return [];
  }
  const requiredSet = new Set<string>(
    Array.isArray(inputSchema.required)
      ? inputSchema.required.filter((item): item is string => typeof item === 'string')
      : []
  );

  return Object.entries(properties as Record<string, unknown>).map(([name, rawDef]) => {
    const def = (rawDef && typeof rawDef === 'object' ? rawDef : {}) as Record<string, unknown>;
    const rawType = Array.isArray(def.type) ? def.type.find((t) => t !== 'null') : def.type;
    const type: SchemaField['type'] =
      rawType === 'string' ||
      rawType === 'number' ||
      rawType === 'integer' ||
      rawType === 'boolean' ||
      rawType === 'object' ||
      rawType === 'array'
        ? rawType
        : 'unknown';

    return {
      name,
      type,
      description: typeof def.description === 'string' ? def.description : undefined,
      required: requiredSet.has(name),
      defaultValue: def.default,
      enumValues: Array.isArray(def.enum) ? def.enum : undefined,
      minimum: typeof def.minimum === 'number' ? def.minimum : undefined,
      maximum: typeof def.maximum === 'number' ? def.maximum : undefined,
    };
  });
}

export function createInitialFormValues(fields: SchemaField[]): Record<string, string | boolean> {
  const values: Record<string, string | boolean> = {};
  for (const field of fields) {
    if (field.type === 'boolean') {
      values[field.name] = typeof field.defaultValue === 'boolean' ? field.defaultValue : false;
    } else if (field.defaultValue !== undefined) {
      values[field.name] =
        typeof field.defaultValue === 'string'
          ? field.defaultValue
          : JSON.stringify(field.defaultValue, null, 2);
    } else {
      values[field.name] = '';
    }
  }
  return values;
}

export function buildArgumentsFromForm(
  fields: SchemaField[],
  formValues: Record<string, string | boolean>
): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
  const result: Record<string, unknown> = {};

  for (const field of fields) {
    const raw = formValues[field.name];
    if (field.type === 'boolean') {
      if (typeof raw === 'boolean') {
        if (field.required || raw || field.defaultValue !== undefined) {
          result[field.name] = raw;
        }
      }
      continue;
    }

    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) {
      if (field.required) {
        return { ok: false, error: `请填写必填参数「${field.name}」` };
      }
      continue;
    }

    if (field.type === 'integer') {
      if (!/^-?\d+$/.test(text)) {
        return { ok: false, error: `参数「${field.name}」必须是整数` };
      }
      result[field.name] = Number.parseInt(text, 10);
    } else if (field.type === 'number') {
      const parsed = Number(text);
      if (Number.isNaN(parsed)) {
        return { ok: false, error: `参数「${field.name}」必须是数字` };
      }
      result[field.name] = parsed;
    } else if (field.type === 'object' || field.type === 'array' || field.type === 'unknown') {
      try {
        const parsed = JSON.parse(text);
        if (field.type === 'array' && !Array.isArray(parsed)) {
          return { ok: false, error: `参数「${field.name}」必须是合法 JSON 数组` };
        }
        if (field.type === 'object' && (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))) {
          return { ok: false, error: `参数「${field.name}」必须是合法 JSON 对象` };
        }
        result[field.name] = parsed;
      } catch {
        if (field.type === 'unknown') {
          result[field.name] = text;
        } else {
          return { ok: false, error: `参数「${field.name}」不是合法的 JSON 格式` };
        }
      }
    } else {
      result[field.name] = typeof raw === 'string' ? raw : text;
    }
  }

  return { ok: true, args: result };
}
