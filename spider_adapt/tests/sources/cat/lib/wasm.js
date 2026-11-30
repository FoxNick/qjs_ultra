/**
 * @fileoverview Standalone WebAssembly JavaScript API
 * Compiled from TypeScript with inlined dependencies
 */

// Native bindings injected by C runtime
//const $ = globalThis.wasm;
//delete globalThis.wasm;

// ============================================================================
// Utility Functions (inlined from utils.ts)
// ============================================================================

/**
 * Converts BufferSource to ArrayBuffer
 * @param {ArrayBuffer | TypedArray} input
 * @returns {ArrayBuffer}
 */
function bufferSourceToArrayBuffer(input) {
  return input instanceof ArrayBuffer
    ? input
    : input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
}

/**
 * Sets the prototype of an object to match a class
 * @param {any} o
 * @param {new (...args: any) => any} c
 * @returns {any}
 */
function proto(o, c) {
  Object.setPrototypeOf(o, c.prototype);
  return o;
}

/**
 * Defines a property on globalThis
 * @param {any} value
 * @param {string} [key]
 * @returns {any}
 */
function def(value, key) {
  if (!key) {
    key = value.name;
    if (!key) {
      throw new Error('Name not specified');
    }
  }
  const isClass = key[0] === key[0].toUpperCase();
  if (isClass) {
    Object.defineProperty(value.prototype || value, Symbol.toStringTag, {
      value: key,
    });
  }
  Object.defineProperty(globalThis, key, {
    value,
    writable: true,
    enumerable: !isClass,
    configurable: true,
  });
  return value;
}

// ============================================================================
// WebAssembly Error Classes
// ============================================================================

export class CompileError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CompileError';
  }
}

export class RuntimeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RuntimeError';
  }
}

export class LinkError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LinkError';
  }
}

function toWasmError(e) {
  if (e && e instanceof Error && 'wasmError' in e) {
    switch (e.wasmError) {
      case 'CompileError':
        return new CompileError(e.message);
      case 'LinkError':
        return new LinkError(e.message);
      case 'RuntimeError':
        return new RuntimeError(e.message);
    }
  }
  return e;
}

// ============================================================================
// WebAssembly.Global
// ============================================================================

const globalInternalsMap = new WeakMap();

export class Global {
  constructor(descriptor, value) {
    globalInternalsMap.set(this, { descriptor, value });
  }

  get value() {
    const i = globalInternalsMap.get(this);
    return i.opaque ? wasm.wasmGlobalGet(i.opaque) : i.value;
  }

  set value(v) {
    const i = globalInternalsMap.get(this);
    if (i.opaque) {
      wasm.wasmGlobalSet(i.opaque, v);
    } else {
      i.value = v;
    }
  }

  valueOf() {
    return this.value;
  }
}

function bindGlobal(g, opaque = wasm.wasmNewGlobal()) {
  const i = globalInternalsMap.get(g);
  if (!i) throw new Error('No internal state for Global');
  i.opaque = opaque;
  return opaque;
}

// ============================================================================
// Import/Export Processing
// ============================================================================

function unwrapImports(importObject = {}) {
  const result = [];

  for (const [moduleName, moduleImports] of Object.entries(importObject)) {
    if (!moduleImports || typeof moduleImports !== 'object') continue;

    for (const [name, v] of Object.entries(moduleImports)) {
      let val;
      let initialValue;
      let kind;

      if (typeof v === 'function') {
        kind = 'function';
        val = v;
      } else if (v instanceof Global) {
        kind = 'global';
        initialValue = v.value;
        val = bindGlobal(v);
      } else if (typeof v === 'number' || typeof v === 'bigint') {
        kind = 'global';
        initialValue = v;
        val = v;
      } else if (v instanceof Memory) {
        kind = 'memory';
        val = v;
      } else if (v instanceof Table) {
        kind = 'table';
        val = v;
      } else {
        throw new LinkError(`Unsupported import type for "${moduleName}.${name}"`);
      }
      result.push({ module: moduleName, name, kind, val, i: initialValue });
    }
  }
  return result;
}

function wrapExports(ex) {
  const e = Object.create(null);
  for (const v of ex) {
    if (v.kind === 'function') {
      const fn = callFunc.bind(null, v.val);
      Object.defineProperty(fn, 'name', { value: v.name });
      e[v.name] = fn;
    } else if (v.kind === 'global') {
      const g = new Global({ value: v.value, mutable: v.mutable });
      bindGlobal(g, v.val);
      e[v.name] = g;
    } else if (v.kind === 'memory') {
      e[v.name] = proto(v.val, Memory);
    } else if (v.kind === 'table') {
      e[v.name] = proto(v.val, Table);
    } else {
      throw new LinkError('Unsupported export type');
    }
  }
  return Object.freeze(e);
}

// ============================================================================
// WebAssembly.Instance
// ============================================================================

const instanceInternalsMap = new WeakMap();

export class Instance {
  constructor(moduleObject, importObject) {
    const modInternal = moduleInternalsMap.get(moduleObject);
    if (!modInternal) throw new Error('No internal state for Module');
    const [opaque, exp] = wasm.wasmNewInstance(
      modInternal.opaque,
      unwrapImports(importObject),
    );
    instanceInternalsMap.set(this, { module: moduleObject, opaque });
    this.exports = wrapExports(exp);
  }
}

function callFunc(func, ...args) {
  try {
    return wasm.wasmCallFunc(func, ...args);
  } catch (err) {
    throw toWasmError(err);
  }
}

// ============================================================================
// WebAssembly.Memory
// ============================================================================

export class Memory {
  constructor(descriptor) {
    return proto(wasm.wasmMemNew(descriptor), Memory);
  }
}

wasm.wasmInitMemory(Memory);

// ============================================================================
// WebAssembly.Module
// ============================================================================

const moduleInternalsMap = new WeakMap();

export class Module {
  constructor(bytes) {
    const buffer = bufferSourceToArrayBuffer(bytes);
    moduleInternalsMap.set(this, {
      buffer,
      opaque: wasm.wasmNewModule(buffer),
    });
  }

  static customSections(moduleObject, sectionName) {
    throw new Error('Method not implemented.');
  }

  static exports(moduleObject) {
    const i = moduleInternalsMap.get(moduleObject);
    if (!i) throw new Error('No internal state for Module');
    return wasm.wasmModuleExports(i.opaque);
  }

  static imports(moduleObject) {
    const i = moduleInternalsMap.get(moduleObject);
    if (!i) throw new Error('No internal state for Module');
    return wasm.wasmModuleImports(i.opaque);
  }
}

// ============================================================================
// WebAssembly.Table
// ============================================================================

export class Table {
  constructor(descriptor, value) {
    return proto(wasm.wasmTableNew(descriptor, value), Table);
  }
}

wasm.wasmInitTable(Table);

// Override Table.prototype.get to return a callable function
// (C layer returns an exported function object which is not directly callable)
Object.defineProperty(Table.prototype, 'get', {
  value: function(index) {
    const fn = wasm.wasmTableGet(this, index);
    if (!fn) return null;
    return callFunc.bind(null, fn);
  },
  writable: true,
  configurable: true,
  enumerable: true,
});

// ============================================================================
// WebAssembly Namespace Functions
// ============================================================================

export async function compile(bytes) {
  return new Module(bytes);
}

export async function compileStreaming(source) {
  const res = await source;
  if (!res.ok) {
    // TODO: throw error?
  }
  const buf = await res.arrayBuffer();
  return compile(buf);
}

export function instantiate(bytes, importObject) {
  if (bytes instanceof Module) {
    return new Instance(bytes, importObject);
  }
  return instantiateAsync(bytes, importObject);
}

async function instantiateAsync(bytes, importObject) {
  const m = await compile(bytes);
  const instance = new Instance(m, importObject);
  return { module: m, instance };
}

export async function instantiateStreaming(source, importObject) {
  const m = await compileStreaming(source);
  const instance = await instantiate(m, importObject);
  return { module: m, instance };
}

export function validate(bytes) {
  const buffer = bufferSourceToArrayBuffer(bytes);
  return wasm.wasmValidate(buffer);
}

// ============================================================================
// Register to globalThis
// ============================================================================

const WebAssembly = {
  Module,
  Instance,
  Memory,
  Table,
  Global,
  CompileError,
  RuntimeError,
  LinkError,
  compile,
  compileStreaming,
  instantiate,
  instantiateStreaming,
  validate,
};

def(WebAssembly, 'WebAssembly');
