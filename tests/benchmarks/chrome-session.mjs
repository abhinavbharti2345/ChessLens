import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function withChrome(executable, action) {
  const profile = await mkdtemp(join(tmpdir(), 'chesslens-chrome-'));
  const child = spawn(executable, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise((resolve) => {
    child.once('exit', resolve);
    child.once('error', resolve);
  });
  let socket;
  try {
    const deadline = Date.now() + 15_000;
    let port;
    while (!port) {
      try {
        [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/);
      } catch (error) {
        if (error.code !== 'ENOENT' || Date.now() >= deadline || child.exitCode !== null) throw error;
        await delay(100);
      }
    }
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
    await once(socket, 'open');
    const pending = new Map();
    const listeners = new Map();
    let next = 0;
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      pending.get(message.id)?.finish(message);
      for (const listener of listeners.get(message.method) ?? []) listener(message.params);
    });
    socket.addEventListener('close', () => {
      for (const { fail } of pending.values()) fail(new Error('Chrome closed its debugging connection'));
    });
    const call = (method, params = {}, timeout = 15_000) => new Promise((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Chrome timed out in ${method}`));
      }, timeout);
      const cleanup = () => {
        clearTimeout(timer);
        pending.delete(id);
      };
      const fail = (error) => { cleanup(); reject(error); };
      pending.set(id, {
        fail,
        finish(message) {
          if (message.error) fail(new Error(message.error.message));
          else { cleanup(); resolve(message.result); }
        },
      });
      try {
        socket.send(JSON.stringify({ method, params, id }));
      } catch (error) {
        fail(error);
      }
    });
    const on = (event, listener) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(listener);
      return () => listeners.get(event).delete(listener);
    };
    await call('Page.enable');
    await call('Runtime.enable');
    const navigate = async (url) => {
      let off;
      const loaded = new Promise((resolve) => { off = on('Page.loadEventFired', resolve); });
      try {
        const response = await call('Page.navigate', { url });
        if (response.errorText) throw new Error(response.errorText);
        await Promise.race([loaded, delay(15_000, undefined, { ref: false }).then(() => {
          throw new Error('Chrome navigation did not load');
        })]);
      } finally {
        off();
      }
    };
    const evaluate = async (fn, args = [], timeout) => {
      const expression = `(${fn.toString()})(...${JSON.stringify(args)})`;
      const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeout);
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    };
    return await action({ call, on, navigate, evaluate, pid: child.pid });
  } finally {
    socket?.close();
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}
