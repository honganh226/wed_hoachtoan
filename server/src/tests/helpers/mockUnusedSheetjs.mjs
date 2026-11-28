import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === 'xlsx') return { url: new URL('./unusedSheetjsStub.mjs', import.meta.url).href, shortCircuit: true };
  return nextResolve(specifier, context);
} });
