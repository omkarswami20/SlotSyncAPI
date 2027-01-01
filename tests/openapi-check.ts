interface Schema {
  $ref?: string;
  type?: string;
  format?: string;
  nullable?: boolean;
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
}
interface Operation {
  responses: Record<string, { content?: Record<string, { schema?: Schema }> }>;
}
export interface ApiDocument {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, Schema> };
}

const FORMATS: Record<string, RegExp> = {
  uuid: /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/,
  date: /^\d{4}-\d\d-\d\d$/,
  'date-time': /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/,
  email: /^[^@\s]+@[^@\s]+$/,
};

/**
 * Where a value differs from its schema. Stricter than OpenAPI: a field that the document does not
 * name is a difference, and so is a named field that is missing unless it is in `optional`.
 */
export function differences(
  doc: ApiDocument,
  schema: Schema,
  value: unknown,
  optional: string[],
  at = 'body',
): string[] {
  if (schema.$ref) {
    const name = schema.$ref.split('/').at(-1)!;
    return differences(doc, doc.components.schemas[name]!, value, optional, at);
  }
  if (value === null) return schema.nullable ? [] : [`${at} is null`];
  if (schema.enum && !schema.enum.includes(value)) return [`${at} is ${JSON.stringify(value)}`];
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return [`${at} is not an array`];
    return value.flatMap((v, i) => differences(doc, schema.items!, v, optional, `${at}[${i}]`));
  }
  if (schema.type === 'object') {
    if (typeof value !== 'object' || Array.isArray(value)) return [`${at} is not an object`];
    const fields = schema.properties ?? {};
    const given = value as Record<string, unknown>;
    return [
      ...Object.keys(given).flatMap((k) => (k in fields ? [] : [`${at}.${k} is not documented`])),
      ...Object.entries(fields).flatMap(([k, s]) => {
        if (k in given) return differences(doc, s, given[k], optional, `${at}.${k}`);
        return optional.includes(k) ? [] : [`${at}.${k} is missing`];
      }),
    ];
  }
  const type = schema.type === 'integer' ? 'number' : schema.type;
  if (typeof value !== type) return [`${at} is a ${typeof value}, not ${schema.type}`];
  if (schema.type === 'integer' && !Number.isInteger(value)) return [`${at} is not whole`];
  const format = FORMATS[schema.format ?? ''];
  return format && !format.test(String(value)) ? [`${at} is not a ${schema.format}`] : [];
}
