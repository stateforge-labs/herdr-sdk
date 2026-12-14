// HERDR-ADR-0009
import { MalformedSchemaError } from '../herdr/errors.ts';
import { OpenRpcField, OpenRpcParamStructure } from './constants.ts';
import { hasMovement, nameDiff } from './diff.ts';
import { isNode, isString, stableText } from './schema.ts';
import type { NameDiff } from './types.ts';

export interface CoreDriftReport {
  readonly openrpc: { readonly committed: string; readonly installed: string };
  readonly coreVersion: { readonly committed: string; readonly installed: string };
  readonly methods: NameDiff;
  readonly schemas: NameDiff;
  readonly changedMethods: readonly string[];
  readonly changedSchemas: readonly string[];
  readonly drifted: boolean;
}

function malformed(detail: string): never {
  throw new MalformedSchemaError(`herdr-core OpenRPC: ${detail}`);
}

function methodShape(method: Readonly<Record<string, unknown>>): string {
  const { name, paramStructure, params, result, errors } = method;
  if (!Array.isArray(params) || !isNode(result) || !Object.hasOwn(result, OpenRpcField.Schema) || !Array.isArray(errors)) {
    return malformed(`incomplete method '${String(name)}'`);
  }
  const parameters = new Map<string, string>();
  for (const param of params) {
    if (!isNode(param) || !isString(param.name) || !Object.hasOwn(param, OpenRpcField.Schema) || parameters.has(param.name)) {
      return malformed(`invalid or duplicate parameter in '${String(name)}'`);
    }
    parameters.set(param.name, stableText(param));
  }
  const shapes = [...parameters.values()];
  return stableText({
    paramStructure,
    params: paramStructure === OpenRpcParamStructure.ByName ? shapes.toSorted() : shapes,
    result,
    errors: errors.map(stableText).toSorted(),
  });
}

function inventory(input: unknown) {
  if (!isNode(input) || !isString(input.openrpc) || !isNode(input.info) || !isString(input.info.version)
      || !Array.isArray(input.methods) || input.methods.length === 0
      || !isNode(input.components) || !isNode(input.components.schemas) || Array.isArray(input.components.schemas)) {
    return malformed('expected a version, methods and component schemas');
  }
  const methods = new Map<string, string>();
  for (const method of input.methods) {
    if (!isNode(method) || !isString(method.name) || methods.has(method.name)) {
      return malformed('invalid or duplicate method');
    }
    methods.set(method.name, methodShape(method));
  }
  const schemas = new Map(Object.entries(input.components.schemas).map(([name, node]) => [name, stableText(node)]));
  return { openrpc: input.openrpc, version: input.info.version, methods, schemas };
}

function changedShapes(copy: ReadonlyMap<string, string>, live: ReadonlyMap<string, string>): string[] {
  return [...copy.keys()].filter((name) => live.has(name) && copy.get(name) !== live.get(name)).toSorted();
}

export function coreDriftBetween(committed: unknown, installed: unknown): CoreDriftReport {
  const copy = inventory(committed);
  const live = inventory(installed);
  const methods = nameDiff([...copy.methods.keys()], [...live.methods.keys()]);
  const schemas = nameDiff([...copy.schemas.keys()], [...live.schemas.keys()]);
  const changedMethods = changedShapes(copy.methods, live.methods);
  const changedSchemas = changedShapes(copy.schemas, live.schemas);
  return {
    openrpc: { committed: copy.openrpc, installed: live.openrpc },
    coreVersion: { committed: copy.version, installed: live.version },
    methods,
    schemas,
    changedMethods,
    changedSchemas,
    drifted: copy.openrpc !== live.openrpc || copy.version !== live.version
      || hasMovement(methods) || hasMovement(schemas) || changedMethods.length > 0 || changedSchemas.length > 0,
  };
}
