// These two imports do NOT resolve to node_modules.
// vite.config.ts maps them onto the real source in ./packages:
//   'react'           -> packages/react/index.js
//   'react-dom/client' -> packages/react-dom/client.js
// So you can put a breakpoint in packages/react-reconciler/src/*.js
// and step through the actual render/commit work.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import ReactInternalsTodoApp from '../to_do'

// ============================================================================
// ENTRY POINT - Where React starts
// ============================================================================
//
// 📖 WHAT HAPPENS HERE:
//
// 1. createRoot(container)
//    [SOURCE] packages/react-dom/src/client/ReactDOMRoot.js:40-76
//    Creates FiberRootNode + RootFiber
//    - FiberRootNode: holds the entire tree state, container info
//    - RootFiber: the root of the fiber tree (tag: HostRoot)
//
// 2. root.render(<App />)
//    [SOURCE] packages/react-dom/src/client/ReactDOMRoot.js:78-95
//    → updateContainer(children, fiberRoot, null, null)
//    → scheduleUpdateOnFiber(rootFiber, SyncLane)
//    → Ensures root is registered with scheduler
//
// 3. Scheduler calls performSyncWorkOnRoot / performConcurrentWorkOnRoot
//    [SOURCE] packages/react-reconciler/src/ReactFiberWorkLoop.js
//    → workLoopSync() or workLoopConcurrent()
//    → For each unit of work:
//        a) beginWork(fiber) → renders component, creates child fibers
//        b) completeWork(fiber) → creates DOM nodes, processes effects
//    → commitRoot() → applies all mutations to actual DOM
//
// 4. StrictMode
//    [SOURCE] packages/react-reconciler/src/ReactFiberBeginWork.js
//    In development, double-invokes:
//    - Render functions (to detect side effects in render)
//    - Effects setup/cleanup (to detect missing cleanup)
//    This is why you might see double console.logs!
//

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ReactInternalsTodoApp />
  </StrictMode>,
)
