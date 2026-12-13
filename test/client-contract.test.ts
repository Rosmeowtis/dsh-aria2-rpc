import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** Rendered element produced by the bundle's `React.createElement` calls. */
type VNode = { type: string; props: Record<string, any> };

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { name: string };
const source = readFileSync(new URL('../../client.js', import.meta.url), 'utf8');

/**
 * The slice of React the bundle uses: element creation, `useState`/`useRef`/
 * `useEffect`, and `useSyncExternalStore`, with a re-render driver so event
 * handlers exercised by a test take effect on the next read of the tree.
 */
function createReact() {
  let hooks: any[] = [];
  let cursor = 0;
  let component: (() => VNode) | undefined;
  let root: VNode;
  /** One render pass; the hook cursor restarts so every pass reads its own slots. */
  const render = (): VNode => { cursor = 0; return component!(); };
  const rerender = (): void => { root = render(); };
  const React = {
    createElement(type: string, props: Record<string, any> | null, ...children: unknown[]): VNode {
      return { type, props: { ...(props ?? {}), children: children.length === 1 ? children[0] : children } };
    },
    useSyncExternalStore(_subscribe: unknown, getSnapshot: () => unknown): unknown { return getSnapshot(); },
    useState<T>(initial: T): [T, (next: T | ((old: T) => T)) => void] {
      const index = cursor++;
      hooks[index] ??= { value: initial };
      const slot = hooks[index] as { value: T };
      const set = (next: T | ((old: T) => T)): void => {
        slot.value = typeof next === 'function' ? (next as (old: T) => T)(slot.value) : next;
        rerender();
      };
      return [slot.value, set];
    },
    useRef<T>(initial: T): { current: T } {
      const index = cursor++;
      hooks[index] ??= { current: initial };
      return hooks[index] as { current: T };
    },
    useEffect(effect: () => void): void {
      const index = cursor++;
      if (hooks[index] === undefined) { hooks[index] = true; effect(); }
    },
  };
  return {
    React,
    mount(next: () => VNode): void { component = next; root = render(); },
    getRoot(): VNode { return root; },
  };
}

/** Depth-first walk over the rendered tree. */
function nodes(node: unknown, out: VNode[] = []): VNode[] {
  if (Array.isArray(node)) {
    for (const child of node) nodes(child, out);
    return out;
  }
  if (node === null || typeof node !== 'object') return out;
  const element = node as VNode;
  out.push(element);
  nodes(element.props?.children, out);
  return out;
}

/**
 * Boot the browser bundle the way client-modules does and wire the services
 * (locale, slots, configForms) with the 0.3 snapshot shapes the page reads.
 */
function createHarness() {
  let registration: { id: string; factory: (require: (specifier: string) => unknown) => any } | undefined;
  new Function('window', source)({ __ModuleLoader__: { load(next: typeof registration) { registration = next; } } });
  assert.equal(registration?.id, pkg.name);

  const react = createReact();
  const module = registration!.factory((specifier) => {
    assert.equal(specifier, 'react');
    return react.React;
  });

  const dictionaries = new Map<string, Record<string, string>>();
  const localeCalls: { ns: string; lang: string }[] = [];
  const locale = {
    register(ns: string, lang: string, dictionary: Record<string, string>) {
      localeCalls.push({ ns, lang });
      dictionaries.set(lang, dictionary);
      return () => {};
    },
    bind(_ns: string) { return (key: string) => dictionaries.get('zh')?.[key] ?? key; },
    subscribe(_listener: () => void) { return () => {}; },
    getSnapshot() { return {}; },
  };

  const mutations: { ops: unknown[]; revision?: number }[] = [];
  const form = {
    getSnapshot: () => ({
      status: 'ready', writable: true, revision: 7,
      value: { rpcHost: '127.0.0.1', rpcPort: 29100, rpcTimeoutMs: 10000 },
    }),
    subscribe: (_listener: () => void) => () => {},
    mutate: async (ops: unknown[], revision?: number) => { mutations.push({ ops, revision }); return true; },
  };
  const describe = {
    getSnapshot: () => ({ view: { namespaces: [{ ns: 'aria2-rpc', secrets: [{ path: ['rpcSecret'], set: true }] }] } }),
    subscribe: (_listener: () => void) => () => {},
  };

  const registered: { definition: any; component: () => VNode }[] = [];
  const slots = {
    injected: [] as string[],
    inject(name: string, callback: () => void) { slots.injected.push(name); callback(); },
    register(definition: any, component: () => VNode) { registered.push({ definition, component }); return () => {}; },
  };
  const configForms = {
    get(id: string) { assert.equal(id, 'aria2-rpc'); return form; },
    describe: () => describe,
  };
  const ready = { configForms, slots };

  const effects: unknown[] = [];
  const ctx = {
    effect(effect: () => unknown) { effects.push(effect()); },
    locale,
    inject(names: string[], callback: (context: typeof ready) => void) {
      assert.deepEqual(names, ['configForms']);
      callback(ready);
    },
  };
  module.apply(ctx);
  react.mount(() => registered[0].component());
  return { module, react, mutations, localeCalls, slots, registered, effects };
}

test('client bundle registers its module, dictionaries and the settings page slot', () => {
  const harness = createHarness();
  assert.deepEqual(harness.module.inject, ['slots', 'locale']);
  assert.deepEqual(harness.localeCalls.map(call => call.lang).sort(), ['en', 'zh']);
  assert.ok(harness.localeCalls.every(call => call.ns === 'aria2-rpc'));
  assert.deepEqual(harness.slots.injected, ['plugins.bundle.config']);
  assert.deepEqual(harness.registered[0].definition, { name: 'plugins.bundle.config', key: pkg.name });
  assert.equal(harness.effects.length, 2);
});

test('the settings page renders live configuration and writes through configForms', async () => {
  const harness = createHarness();
  const tree = () => nodes(harness.react.getRoot());
  const texts = () => tree().map(node => node.props.children).filter(child => typeof child === 'string');

  assert.ok(texts().includes('已配置'), 'the stored-secret badge comes from the redacted settings view');
  const port = tree().find(node => node.type === 'input' && node.props.id === 'aria2-rpcPort');
  assert.equal(port?.props.value, 29100);

  const secret = tree().find(node => node.type === 'input' && node.props.id === 'aria2-secret')!;
  secret.props.onChange({ target: { value: 's3cret' } });

  const form = tree().find(node => node.type === 'form')!;
  await form.props.onSubmit({ preventDefault() {} });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(harness.mutations.at(-1), { ops: [{ op: 'set', path: ['rpcSecret'], value: 's3cret' }], revision: 7 });
  assert.ok(texts().includes('连接设置已保存。'));

  const clear = tree().find(node => node.type === 'button' && node.props.children === '清除密钥')!;
  await clear.props.onClick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(harness.mutations.at(-1), { ops: [{ op: 'unset', path: ['rpcSecret'] }], revision: 7 });
});

test('the connection test posts the draft secret to the plugin endpoint without saving', async () => {
  const calls: { url: string; init: any }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init: any) => {
    calls.push({ url: String(url), init });
    return { ok: true, status: 200, json: async () => ({ ok: true, version: '1.37.0' }) };
  }) as typeof fetch;
  try {
    const harness = createHarness();
    const tree = () => nodes(harness.react.getRoot());
    tree().find(node => node.type === 'input' && node.props.id === 'aria2-secret')!
      .props.onChange({ target: { value: 's3cret' } });
    await tree().find(node => node.type === 'button' && String(node.props.className).startsWith('aria2-rpc-test'))!
      .props.onClick();
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, './api/aria2-rpc.test');
    assert.equal(calls[0].init.method, 'POST');
    assert.deepEqual(JSON.parse(calls[0].init.body), {
      rpcHost: '127.0.0.1', rpcPort: 29100, rpcTimeoutMs: 10000, rpcSecret: 's3cret',
    });
    assert.ok(tree().some(node => typeof node.props.children === 'string' && node.props.children.startsWith('连接成功，aria2 版本：1.37.0')));
    assert.equal(harness.mutations.length, 0, 'a connection test never persists settings');
  } finally {
    globalThis.fetch = original;
  }
});
