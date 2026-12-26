// Crate: a small JSON Schema validator.
//
// It covers the keywords schema/feed-v1.json and schema/state-v1.json use
// and nothing more: type, const, enum, required, properties, items,
// minItems, minLength, maxLength, pattern, minimum, maximum,
// exclusiveMinimum, anyOf and $ref to #/$defs. An unknown keyword is
// ignored, as the specification allows. One file, no dependency, so the
// browser, the tests and the Edge Functions all check a feed the same way.
// supabase/functions/_shared/crates/validate.js is a byte copy of this file;
// crates/tests/shared-copies.test.mjs fails when they differ.

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function typeMatches(v, want) {
  const have = typeOf(v);
  if (have === want) return true;
  return want === 'number' && have === 'integer';
}

function sameValue(a, b) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Validate `value` against `schema`. `root` is the document that holds
 * `$defs`. Returns a list of { path, message }; empty means valid.
 */
export function validate(value, schema, root = schema, path = '') {
  const errors = [];
  check(value, schema, root, path, errors);
  return errors;
}

function check(value, schema, root, path, errors) {
  if (schema === true || schema == null) return;
  const at = path || '(root)';

  if (schema.$ref) {
    const name = schema.$ref.replace(/^#\/\$defs\//, '');
    const target = root.$defs && root.$defs[name];
    if (!target) {
      errors.push({ path: at, message: 'unknown $ref ' + schema.$ref });
      return;
    }
    check(value, target, root, path, errors);
    return;
  }

  if (schema.anyOf) {
    const ok = schema.anyOf.some((s) => validate(value, s, root, path).length === 0);
    if (!ok) errors.push({ path: at, message: 'matches none of the allowed shapes' });
  }

  if ('const' in schema && !sameValue(value, schema.const)) {
    errors.push({ path: at, message: 'must be ' + JSON.stringify(schema.const) });
  }

  if (schema.enum && !schema.enum.some((e) => sameValue(value, e))) {
    errors.push({ path: at, message: 'must be one of ' + JSON.stringify(schema.enum) });
  }

  if (schema.type) {
    const wants = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!wants.some((w) => typeMatches(value, w))) {
      errors.push({ path: at, message: 'must be ' + wants.join(' or ') + ', got ' + typeOf(value) });
      return;
    }
  }

  if (typeof value === 'string') {
    if (schema.minLength != null && value.length < schema.minLength) {
      errors.push({ path: at, message: 'must not be empty' });
    }
    if (schema.maxLength != null && value.length > schema.maxLength) {
      errors.push({ path: at, message: 'is longer than ' + schema.maxLength + ' characters' });
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      errors.push({ path: at, message: 'does not match ' + schema.pattern });
    }
  }

  if (typeof value === 'number') {
    if (schema.minimum != null && value < schema.minimum) {
      errors.push({ path: at, message: 'must be at least ' + schema.minimum });
    }
    if (schema.maximum != null && value > schema.maximum) {
      errors.push({ path: at, message: 'must be at most ' + schema.maximum });
    }
    if (schema.exclusiveMinimum != null && value <= schema.exclusiveMinimum) {
      errors.push({ path: at, message: 'must be more than ' + schema.exclusiveMinimum });
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) {
      errors.push({ path: at, message: 'needs at least ' + schema.minItems + ' item' + (schema.minItems === 1 ? '' : 's') });
    }
    if (schema.items) {
      value.forEach((item, i) => check(item, schema.items, root, path + '[' + i + ']', errors));
    }
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    (schema.required || []).forEach((key) => {
      if (!(key in value)) {
        errors.push({ path: path ? path + '.' + key : key, message: 'is required' });
      }
    });
    Object.keys(schema.properties || {}).forEach((key) => {
      if (key in value) {
        check(value[key], schema.properties[key], root, path ? path + '.' + key : key, errors);
      }
    });
  }
}

/** One line a person can read: "tracks[3].provenance is required". */
export function describe(errors, limit = 3) {
  const lines = errors.slice(0, limit).map((e) => e.path + ' ' + e.message);
  if (errors.length > limit) lines.push('and ' + (errors.length - limit) + ' more');
  return lines.join('; ');
}

/**
 * Split a feed into the tracks that pass the track schema and the ones that
 * do not. A rejected track is reported with its id and reason, never
 * dropped silently. A second track with an id already seen is rejected.
 */
export function partitionTracks(tracks, feedSchema) {
  const trackSchema = feedSchema.$defs.track;
  const accepted = [];
  const rejected = [];
  const seen = new Set();
  tracks.forEach((track, i) => {
    const id = track && typeof track === 'object' && typeof track.id === 'string' && track.id
      ? track.id
      : null;
    const errors = validate(track, trackSchema, feedSchema, '');
    if (errors.length) {
      rejected.push({ id, index: i, reason: describe(errors) });
    } else if (seen.has(id)) {
      rejected.push({ id, index: i, reason: 'id appears more than once in this feed' });
    } else {
      seen.add(id);
      accepted.push(track);
    }
  });
  return { accepted, rejected };
}
