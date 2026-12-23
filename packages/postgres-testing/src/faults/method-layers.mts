import { vi } from 'vitest'

type Method = (...args: unknown[]) => unknown
type Layer<Args extends unknown[], Result> = (next: () => Result, args: Args) => Result

interface LayerStack {
  dispatch: Method
  layers: Layer<unknown[], unknown>[]
  restore: () => void
}

const stacks = new WeakMap<Method, LayerStack>()
/** Maps each wrapper to the caller's mock it hides. */
const hiddenMocks = new WeakMap<Method, Method>()

function installStack(target: object, host: Record<string, Method>, method: string): LayerStack {
  // `vi.restoreAllMocks()` removes our spy but leaves the wrapper, so look through it.
  const original = hiddenMocks.get(host[method]!) ?? host[method]!
  const alreadyMocked = vi.isMockFunction(original)
  // `vi.spyOn` returns an existing mock instead of wrapping it, so hide the caller's mock.
  if (alreadyMocked) {
    const wrapper: Method = (...args) => Reflect.apply(original, target, args)
    hiddenMocks.set(wrapper, original)
    host[method] = wrapper
  }
  const base = host[method]!
  const spy = vi.spyOn(host, method)

  const layers: LayerStack['layers'] = []
  const run = (depth: number, active: LayerStack['layers'], args: unknown[]): unknown => {
    const layer = active[depth]
    return layer
      ? layer(() => run(depth - 1, active, args), args)
      : Reflect.apply(base, target, args)
  }
  const dispatch: Method = (...args) => run(layers.length - 1, [...layers], args)
  spy.mockImplementation(dispatch)

  const restore = () => {
    // `vi.restoreAllMocks()` may already have removed the spy, and another one may have replaced it.
    if (host[method] === spy) spy.mockRestore()
    if (alreadyMocked && host[method] === base) host[method] = original
  }
  const stack = { dispatch, layers, restore }
  stacks.set(spy, stack)
  return stack
}

/**
 * Add `layer` around `target[method]`; returns the function that removes only this layer.
 * All layers on one method share a spy. The newest runs first, and `next` calls the one below.
 */
export function addMethodLayer<Args extends unknown[], Result>(
  target: object,
  method: string,
  layer: Layer<Args, Result>,
): () => void {
  const host = target as Record<string, Method>
  const current = host[method]!
  const existing = stacks.get(current)
  // `vi.resetAllMocks()` drops the spy's implementation, and its layers with it.
  const live =
    existing && vi.mocked(current).getMockImplementation() === existing.dispatch
      ? existing
      : undefined
  const { layers, restore } = live ?? installStack(target, host, method)

  const added: Layer<unknown[], unknown> = (next, args) =>
    layer(next as () => Result, args as unknown as Args)
  layers.push(added)
  return () => {
    const index = layers.indexOf(added)
    if (index === -1) return
    layers.splice(index, 1)
    if (layers.length === 0) restore()
  }
}
