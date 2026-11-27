# React 完整工作原理：从 `createRoot` 到 DOM 操作

> 基于 React 19.3.0 源码，每一步都链接到实际代码位置。
> 目标：**零魔法** —— 你写的每一行 React 代码，最终都是 JavaScript 操作 DOM。

---

## 目录

1. [你的代码变成了什么？](#1-你的代码变成了什么)
2. [`createRoot` 做了什么](#2-createroot-做了什么)
3. [`root.render()` 触发首次渲染](#3-rootrender-触发首次渲染)
4. [渲染阶段（Render Phase）—— 纯计算，不碰 DOM](#4-渲染阶段render-phase纯计算不碰-dom)
5. [提交阶段（Commit Phase）—— 真正操作 DOM](#5-提交阶段commit-phase真正操作-dom)
6. [Hooks 完全解析](#6-hooks-完全解析)
7. [更新流程：从 setState 到屏幕刷新](#7-更新流程从-setstate-到屏幕刷新)
8. [完整生命周期图](#8-完整生命周期图)

---

## 1. 你的代码变成了什么？

### 1.1 JSX 转换

你写的：

```jsx
function HelloMessage({ name }) {
  return <div>Hello {name}</div>;
}
```

编译后变成（JSX Transform）：

```js
function HelloMessage({ name }) {
  return React.createElement('div', null, 'Hello ', name);
}
// 或者使用新的 JSX Transform：
import { jsx } from 'react/jsx-runtime';
function HelloMessage({ name }) {
  return jsx('div', { children: ['Hello ', name] });
}
```

### 1.2 `React.createElement` 创建 Element 对象

**源码位置：** `packages/react/src/jsx/ReactJSXElement.js:170-238`

```javascript
function ReactElement(type, key, props, owner, debugStack, debugTask) {
  const element = {
    // 这个标签让 React 能识别这是一个 React Element
    $$typeof: REACT_ELEMENT_TYPE,

    // 内置属性
    type,        // 'div' 或函数组件
    key,
    ref,
    props,       // { children: ..., className: ... }
  };
  
  if (__DEV__) {
    Object.freeze(element.props);
    Object.freeze(element);
  }
  
  return element;
}
```

**关键点：**
- **Element 是不可变的普通对象**，不是组件实例，不是 DOM 节点
- `$$typeof: REACT_ELEMENT_TYPE` 防止 XSS 攻击（JSON 不含 Symbol）
- Element 可以嵌套，形成虚拟 DOM 树
- **Element 是"描述"，不是"实例"**

---

## 2. `createRoot` 做了什么

### 2.1 入口函数

**源码位置：** `packages/react-dom/src/client/ReactDOMRoot.js:171-262`

```javascript
export function createRoot(
  container: Element | Document | DocumentFragment,
  options?: CreateRootOptions,
): RootType {
  // 1. 验证容器是否是有效的 DOM 元素
  if (!isValidContainer(container)) {
    throw new Error('Target container is not a DOM element.');
  }

  // 2. 解析选项（StrictMode、identifierPrefix、错误回调等）
  let isStrictMode = false;
  let identifierPrefix = '';
  // ... 解析 options

  // 3. ★★★ 创建 FiberRoot（React 内部数据结构的根）★★★
  const root = createContainer(
    container,
    ConcurrentRoot,      // 使用并发模式
    null,
    isStrictMode,
    concurrentUpdatesByDefaultOverride,
    identifierPrefix,
    onUncaughtError,
    onCaughtError,
    onRecoverableError,
    onDefaultTransitionIndicator,
    transitionCallbacks,
  );

  // 4. 将容器标记为 React 根容器
  markContainerAsRoot(root.current, container);

  // 5. ★★★ 注册所有事件监听器 ★★★
  listenToAllSupportedEvents(rootContainerElement);

  // 6. 返回 ReactDOMRoot 实例
  return new ReactDOMRoot(root);
}
```

### 2.2 `createContainer` 创建 FiberRoot

**源码位置：** `packages/react-reconciler/src/ReactFiberReconciler.js:235-280`

```javascript
export function createContainer(
  containerInfo: Container,  // 你的 DOM 容器元素
  tag: RootTag,              // ConcurrentRoot 或 LegacyRoot
  ...
): OpaqueRoot {
  const hydrate = false;
  const initialChildren = null;
  
  // 创建 FiberRoot - 这是 React 内部树的根
  const root = createFiberRoot(
    containerInfo,
    tag,
    hydrate,
    initialChildren,
    hydrationCallbacks,
    isStrictMode,
    identifierPrefix,
    null,
    onUncaughtError,
    onCaughtError,
    onRecoverableError,
    onDefaultTransitionIndicator,
    transitionCallbacks,
  );
  
  return root;
}
```

### 2.3 ReactDOMRoot 对象

**源码位置：** `packages/react-dom/src/client/ReactDOMRoot.js:102-136`

```javascript
function ReactDOMRoot(internalRoot: FiberRoot) {
  this._internalRoot = internalRoot;  // 持有 FiberRoot 引用
}

ReactDOMRoot.prototype.render = function (children: ReactNodeList): void {
  const root = this._internalRoot;
  if (root === null) {
    throw new Error('Cannot update an unmounted root.');
  }
  // ★★★ 调用 updateContainer 开始渲染 ★★★
  updateContainer(children, root, null, null);
};
```

**`createRoot` 总结：**
1. 验证 DOM 容器
2. 创建 `FiberRoot`（React 内部数据结构）
3. 将容器标记为 React 根
4. **注册所有事件委托到根容器上**（事件系统核心）
5. 返回持有 `FiberRoot` 的 `ReactDOMRoot` 对象

---

## 3. `root.render()` 触发首次渲染

### 3.1 `updateContainer` 入口

**源码位置：** `packages/react-reconciler/src/ReactFiberReconciler.js:353-370`

```javascript
export function updateContainer(
  element: ReactNodeList,      // <HelloMessage name="Taylor" />
  container: OpaqueRoot,        // FiberRoot
  parentComponent: ?component,
  callback: ?Function,
): Lane {
  const current = container.current;  // 当前根 Fiber
  const lane = requestUpdateLane(current);  // 请求一个更新优先级（lane）
  
  updateContainerImpl(
    current,
    lane,
    element,
    container,
    parentComponent,
    callback,
  );
  return lane;
}
```

### 3.2 `updateContainerImpl` 核心逻辑

**源码位置：** `packages/react-reconciler/src/ReactFiberReconciler.js:393-450+`

```javascript
function updateContainerImpl(
  rootFiber: Fiber,
  lane: Lane,
  element: ReactNodeList,
  container: OpaqueRoot,
  parentComponent: ?component,
  callback: ?Function,
): void {
  // 1. 获取上下文
  const context = getContextForSubtree(parentComponent);
  
  // 2. 创建 Update 对象
  const update = createUpdate(lane);
  update.payload = { element };  // ★ 要渲染的元素在这里
  
  // 3. 将 Update 入队到根 Fiber
  enqueueUpdate(current, update, lane);
  
  // 4. ★★★ 调度更新 ★★★
  const root = scheduleUpdateOnFiber(current, lane);
  
  // 5. 如果有回调，注册它
  if (callback !== null && callback !== undefined) {
    // ... 处理回调
  }
}
```

### 3.3 `scheduleUpdateOnFiber` — 调度渲染

**源码位置：** `packages/react-reconciler/src/ReactFiberWorkLoop.js:987-1066+`

```javascript
export function scheduleUpdateOnFiber(
  root: FiberRoot,
  fiber: Fiber,
  lane: Lane,
) {
  // 1. 标记根有待处理的更新
  markRootUpdated(root, lane);
  
  // 2. 确保根被调度
  ensureRootIsScheduled(root, eventTime);  // → 调用 Scheduler
  
  // 3. 如果在渲染阶段触发的更新，特殊处理
  if ((executionContext & RenderContext) !== NoContext && root === workInProgressRoot) {
    workInProgressRootRenderPhaseUpdatedLanes = mergeLanes(
      workInProgressRootRenderPhaseUpdatedLanes,
      lane,
    );
  } else {
    // 4. 正常情况：请求调度
    if (__DEV__) {
      if (isDevToolsPresent) {
        addFiberToLanesMap(root, fiber, lane);
      }
    }
    // ... 
  }
}
```

**此时发生的事情：**
1. React 将你的 `<HelloMessage name="Taylor" />` 元素包装成 `Update` 对象
2. `Update` 被放入根 Fiber 的更新队列
3. React 请求 Scheduler 在合适的时机执行渲染
4. **还没有执行任何组件函数，没有创建任何 DOM**

---

## 4. 渲染阶段（Render Phase）—— 纯计算，不碰 DOM

> **核心原则：渲染阶段可以重复执行多次（并发模式），所以必须纯函数，不能有副作用**

### 4.1 工作循环（Work Loop）

**源码位置：** `packages/react-reconciler/src/ReactFiberWorkLoop.js`

Scheduler 回调触发后，进入工作循环：

```javascript
function workLoopSync() {
  while (workInProgress !== null) {
    performUnitOfWork(workInProgress);
  }
}

function workLoopConcurrent() {
  while (workInProgress !== null && !shouldYield()) {
    performUnitOfWork(workInProgress);
  }
}
```

### 4.2 `performUnitOfWork` 处理每个 Fiber

对于每个 Fiber 节点：

1. **beginWork**：处理当前节点，返回子节点
2. **如果子节点存在**：处理子节点
3. **completeWork**：当前节点处理完成

### 4.3 `beginWork` — 根据 Fiber 类型分发

**源码位置：** `packages/react-reconciler/src/ReactFiberBeginWork.js`

```javascript
function beginWork(
  current: Fiber | null,
  workInProgress: Fiber,
  renderLanes: Lanes,
): Fiber | null {
  // 根据 workInProgress.tag 分发不同类型
  switch (workInProgress.tag) {
    case FunctionComponent:
    case SimpleMemoComponent:
      return updateFunctionComponent(current, workInProgress, ...);
    
    case ClassComponent:
      return updateClassComponent(current, workInProgress, ...);
    
    case HostComponent:        // div, span 等 DOM 元素
      return updateHostComponent(workInProgress);
    
    case HostText:             // 文本节点
      return updateHostText(workInProgress);
      
    case ContextProvider:
      return updateContextProvider(current, workInProgress, ...);
      
    // ... 其他类型
  }
}
```

### 4.4 `updateFunctionComponent` — 执行你的函数组件！

**源码位置：** `packages/react-reconciler/src/ReactFiberBeginWork.js:1450-1559`

```javascript
function updateFunctionComponent(
  current: null | Fiber,
  workInProgress: Fiber,
  Component: any,          // ★ 你的 HelloMessage 函数 ★
  nextProps: any,          // { name: 'Taylor' }
  renderLanes: Lanes,
) {
  // 1. 开发模式警告检查
  if (__DEV__) {
    // 检查是否错误地继承了 Component
    // 检查 legacy context API 使用
  }

  // 2. 准备 context
  let context;
  if (!disableLegacyContext) {
    const unmaskedContext = getUnmaskedContext(workInProgress, Component, true);
    context = getMaskedContext(workInProgress, unmaskedContext);
  }

  // 3. ★★★ 准备读取 Context ★★★
  prepareToReadContext(workInProgress, renderLanes);

  // 4. ★★★ 调用 renderWithHooks 执行你的组件！★★★
  nextChildren = renderWithHooks(
    current,
    workInProgress,
    Component,     // HelloMessage
    nextProps,      // { name: 'Taylor' }
    context,
    renderLanes,
  );
  
  // 5. 如果可以复用（props 和状态都没变），跳过
  if (current !== null && !didReceiveUpdate) {
    bailoutHooks(current, workInProgress, renderLanes);
    return bailoutOnAlreadyFinishedWork(current, workInProgress, renderLanes);
  }

  // 6. 协调子元素
  reconcileChildren(current, workInProgress, nextChildren, renderLanes);
  
  return workInProgress.child;
}
```

### 4.5 `renderWithHooks` — Hooks 的核心

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:505-634`

这是 Hooks 系统的核心！详见第 6 节。

```javascript
export function renderWithHooks<Props, SecondArg>(
  current: Fiber | null,
  workInProgress: Fiber,
  Component: (p: Props, arg: SecondArg) => any,
  props: Props,
  secondArg: SecondArg,
  nextRenderLanes: Lanes,
): any {
  // 1. 设置全局变量
  renderLanes = nextRenderLanes;
  currentlyRenderingFiber = workInProgress;

  // 2. 清空当前 Fiber 的 hook 状态
  workInProgress.memoizedState = null;
  workInProgress.updateQueue = null;
  workInProgress.lanes = NoLanes;

  // 3. ★★★ 根据 mount/update 选择 Dispatcher ★★★
  if (current === null || current.memoizedState === null) {
    ReactSharedInternals.H = HooksDispatcherOnMount;   // 首次渲染
  } else {
    ReactSharedInternals.H = HooksDispatcherOnUpdate;   // 更新渲染
  }

  // 4. ★★★ 执行你的组件函数！★★★
  let children = Component(props, secondArg);  // HelloMessage({ name: 'Taylor' })

  // 5. 如果有渲染阶段的更新，重新渲染
  if (didScheduleRenderPhaseUpdateDuringThisPass) {
    children = renderWithHooksAgain(workInProgress, Component, props, secondArg);
  }

  // 6. StrictMode 下再执行一次（检测副作用）
  if (shouldDoubleRenderDEV) {
    children = renderWithHooksAgain(workInProgress, Component, props, secondArg);
  }

  // 7. 清理：将 Dispatcher 设为无效
  finishRenderingHooks(current, workInProgress, Component);
  
  return children;  // 返回 <div>Hello Taylor</div>
}
```

### 4.6 `completeWork` — 处理宿主组件

**源码位置：** `packages/react-reconciler/src/ReactFiberCompleteWork.js`

对于 `div` 这样的宿主组件：

```javascript
function completeWork(
  current: Fiber | null,
  workInProgress: Fiber,
  renderLanes: Lanes,
): Fiber | null {
  switch (workInProgress.tag) {
    case HostComponent: {
      // 1. 创建 DOM 元素实例（首次）
      var instance = createInstance(
        workInProgress.type,           // 'div'
        newProps,                      // { children: ... }
        rootContainerInstance,         // document.getElementById('container')
        currentHostContext,
        workInProgress,
      );
      
      // 2. 追加子节点到这个 DOM 元素
      appendAllChildren(instance, workInProgress, false, false);
      
      // 3. 设置初始属性
      finalizeInitialChildren(instance, type, newProps, ...);
      
      // 4. 将 DOM 实例保存到 Fiber
      workInProgress.stateNode = instance;
    }
  }
}
```

**注意：** 这里创建了真实的 DOM 元素，但**还没有插入到页面中**！

### 4.7 渲染阶段完成后的结果

渲染阶段完成后，我们有一棵完整的 "workInProgress" Fiber 树：

```
FiberRoot
 └── HostRoot (stateNode = container DOM element)
     └── FunctionComponent (HelloMessage)
         └── HostComponent (div)  ← stateNode = 真实的 div DOM 元素
             └── HostText ("Hello Taylor")  ← stateNode = 真实的文本节点
```

每条 Fiber 上都有 `flags` 标记，表示需要对 DOM 做什么操作：
- `Placement`：需要插入 DOM
- `Update`：需要更新属性
- `Deletion`：需要删除

---

## 5. 提交阶段（Commit Phase）—— 真正操作 DOM

> **提交阶段是同步的、不可中断的，会直接修改 DOM**

### 5.1 `commitRoot` 入口

**源码位置：** `packages/react-reconciler/src/ReactFiberWorkLoop.js`

```javascript
function commitRoot(root) {
  // 1. 获取待提交的 workInProgress 树
  const finishedWork = root.finishedWork;
  
  // 2. 提交前准备
  commitBeforeMutationEffects(root, finishedWork);
  
  // 3. ★★★ mutation 阶段：DOM 变更 ★★★
  commitMutationEffects(root, finishedWork, lanes);
  
  // 4. layout 阶段：useLayoutEffect、ref
  commitLayoutEffects(finishedWork, root, lanes);
  
  // 5. ★★★ passive 阶段：useEffect（异步）★★★
  // 通过 Scheduler.scheduleCallback(NormalPriority, flushPassiveEffects) 调度
  
  // 6. 交换树
  root.current = finishedWork;
}
```

### 5.2 Mutation 阶段 — DOM 变更

**源码位置：** `packages/react-reconciler/src/ReactFiberCommitWork.js`

遍历有 effect 的 Fiber，根据 flags 执行操作：

#### 5.2.1 插入 DOM（Placement）

当 Fiber 有 `Placement` 标志时：

```javascript
// 伪代码展示实际流程
function commitPlacement(finishedWork) {
  // 1. 获取父节点的 DOM 实例
  const parentStateNode = getParentStateNode(finishedWork);
  
  // 2. 获取当前节点的 DOM 实例（在 completeWork 中已创建）
  const node = finishedWork.stateNode;  // 真实的 DOM 元素
  
  // 3. 插入到父节点
  insertOrAppendPlacementNode(node, before, parentStateNode);
}
```

**实际的 DOM 操作在 `react-dom-bindings` 中：**

**源码位置：** `packages/react-dom-bindings/src/client/ReactFiberConfigDOM.js`

```javascript
// ★★★ 这就是最终操作 DOM 的地方 ★★★

export function appendChild(
  parentInstance: Instance,
  child: Instance | TextInstance,
): void {
  parentInstance.appendChild(child);  // ★ 调用原生 DOM API ★
}

export function appendChildToContainer(
  container: Container,
  child: Instance | TextInstance,
): void {
  var parentNode;
  if (container.nodeType === COMMENT_NODE) {
    parentNode = container.parentNode;
    parentNode.insertBefore(child, container);
  } else {
    container.appendChild(child);  // ★ 调用原生 DOM API ★
  }
}

export function insertBefore(
  parentInstance: Instance,
  child: Instance | TextInstance,
  beforeChild: Instance | TextInstance,
): void {
  parentInstance.insertBefore(child, beforeChild);  // ★ 调用原生 DOM API ★
}

export function removeChild(
  parentInstance: Instance,
  child: Instance | TextInstance,
): void {
  parentInstance.removeChild(child);  // ★ 调用原生 DOM API ★
}
```

#### 5.2.2 更新 DOM 属性（Update）

```javascript
function commitWork(current, finishedWork) {
  switch (finishedWork.tag) {
    case HostComponent: {
      var instance = finishedWork.stateNode;
      var newProps = finishedWork.memoizedProps;
      var oldProps = current !== null ? current.memoizedProps : newProps;
      
      // ★ 更新 DOM 属性 ★
      updateDOMProperties(instance, oldProps, newProps, ...);
      break;
    }
  }
}
```

**`updateDOMProperties` 最终调用：**

**源码位置：** `packages/react-dom-bindings/src/client/ReactDOMComponent.js`

```javascript
// 这些就是你在 JavaScript 中手动操作 DOM 时用的相同 API
function updateDOMProperty(domElement, tag, key, value, ...) {
  switch (key) {
    case 'style':
      setValueForStyle(domElement, value);  // → domElement.style.xxx = xxx
      break;
    case 'className':
      setValueForAttribute(domElement, 'class', value);  // → domElement.setAttribute('class', value)
      break;
    default:
      if (registrationNameDependencies.hasOwnProperty(key)) {
        // 事件处理（已经在 createRoot 时委托）
      } else {
        setValueForAttribute(domElement, key, value);  // → domElement.setAttribute(key, value)
      }
  }
}
```

### 5.3 Layout 阶段 — 同步副作用

**源码位置：** `packages/react-reconciler/src/ReactFiberCommitWork.js`, `ReactFiberCommitEffects.js`

```javascript
// useLayoutEffect 在这里同步执行
commitHookEffectListMount(HookLayout | HookHasEffect, fiber);

// Ref 绑定在这里同步执行
markRef(fiber);
commitAttachRef(fiber);  // → ref.current = domElement
```

### 5.4 Passive 阶段 — 异步副作用（useEffect）

**源码位置：** `packages/react-reconciler/src/ReactFiberCommitEffects.js:304-337`, `ReactFiberWorkLoop.js:4691-4726`

```javascript
// useEffect 不在 commitRoot 中同步执行
// 而是通过 Scheduler 异步调度

// 在 commitRoot 结束时：
scheduleCallback(NormalSchedulerPriority, () => {
  flushPassiveEffects();  // 在浏览器绘制之后执行
});

// flushPassiveEffects 内部：
function flushPassiveEffectsImpl() {
  // 1. 先执行所有 cleanup（上次的 destroy 函数）
  commitHookPassiveUnmountEffects(root, HookPassive);
  
  // 2. 再执行所有 effect（这次的 create 函数）
  commitHookPassiveMountEffects(root, HookPassive);
}
```

**`commitHookEffectListMount` — 真正执行你的 effect 函数：**

**源码位置：** `packages/react-reconciler/src/ReactFiberCommitEffects.js:140-246`

```javascript
export function commitHookEffectListMount(
  flags: HookFlags,
  finishedWork: Fiber,
) {
  const updateQueue = finishedWork.updateQueue;
  const lastEffect = updateQueue.lastEffect;
  
  if (lastEffect !== null) {
    const firstEffect = lastEffect.next;
    let effect = firstEffect;
    
    do {
      if ((effect.tag & flags) === flags) {
        // ★ 执行你的 effect 创建函数 ★
        const create = effect.create;
        const inst = effect.inst;
        
        let destroy = create();  // ★ 调用你写的 useEffect 回调 ★
        inst.destroy = destroy;  // 保存 cleanup 函数
      }
      effect = effect.next;
    } while (effect !== firstEffect);
  }
}
```

### 5.5 DOM 操作总结

| 你写的 React 代码 | 最终执行的 DOM API |
|---|---|
| `<div className="foo">` | `document.createElement('div')` + `element.setAttribute('class', 'foo')` |
| `{count}` 文本 | `document.createTextNode('42')` |
| 条件渲染 `{show && <Comp />}` | `parent.appendChild()` 或 `parent.removeChild()` |
| 列表渲染 `.map()` | 循环 `appendChild()` |
| `onClick={handler}` | 不绑定到元素，而是委托到 root（`addEventListener` 在 `createRoot` 时） |
| `ref={myRef}` | `myRef.current = domElement`（在 layout 阶段） |
| `style={{ color: 'red' }}` | `element.style.color = 'red'` |

---

## 6. Hooks 完全解析

### 6.1 Hooks 数据结构

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:197-203`

```javascript
// 每个 Hook 在 Fiber 上的存储结构
type Hook = {
  memoizedState: any,           // 当前状态值（useState 的 state，useEffect 的 effect 对象等）
  baseState: any,               // 基础状态（用于跳过的更新）
  baseQueue: Update<any, any> | null,  // 基础队列（被跳过的低优先级更新）
  queue: any,                   // 更新队列（useState 的 setState 队列）
  next: Hook | null,            // 下一个 Hook（链表指针）
};
```

**关键：Hooks 以链表形式存储在 `fiber.memoizedState` 上！**

```
Fiber (HelloMessage)
└── memoizedState → Hook0 (useState: count)
                    ├── memoizedState: 0
                    ├── queue: { pending: Update → Update → Update }
                    └── next → Hook1 (useEffect)
                              ├── memoizedState: Effect { create, deps, ... }
                              └── next → Hook2 (useCallback)
                                        ├── memoizedState: [fn, deps]
                                        └── next → null
```

### 6.2 Dispatcher 机制 — Hooks 如何知道是 mount 还是 update

**源码位置：** `packages/react/src/ReactHooks.js:24-42`

```javascript
// 你调用 useState 时：
export function useState(initialState) {
  const dispatcher = resolveDispatcher();  // 读取全局 dispatcher
  return dispatcher.useState(initialState);  // 委托给 dispatcher
}

function resolveDispatcher() {
  const dispatcher = ReactSharedInternals.H;  // 全局变量！
  if (__DEV__) {
    if (dispatcher === null) {
      console.error('Invalid hook call. Hooks can only be called inside...');
    }
  }
  return dispatcher;
}
```

**Dispatcher 表（mount 时）：**

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:3926-3952`

```javascript
const HooksDispatcherOnMount: Dispatcher = {
  readContext,
  use,
  useCallback: mountCallback,     // ★ 首次渲染用 mountXXX
  useContext: readContext,
  useEffect: mountEffect,
  useMemo: mountMemo,
  useReducer: mountReducer,
  useRef: mountRef,
  useState: mountState,           // ★
  // ...
};
```

**Dispatcher 表（update 时）：**

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:3954-3980`

```javascript
const HooksDispatcherOnUpdate: Dispatcher = {
  useCallback: updateCallback,    // ★ 更新时用 updateXXX
  useEffect: updateEffect,
  useMemo: updateMemo,
  useReducer: updateReducer,
  useRef: updateRef,
  useState: updateState,          // ★
  // ...
};
```

**无效 Dispatcher（渲染之外）：**

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:3898-3924`

```javascript
export const ContextOnlyDispatcher: Dispatcher = {
  useCallback: throwInvalidHookError,  // ★ 全部抛错！★
  useContext: throwInvalidHookError,
  useEffect: throwInvalidHookError,
  useState: throwInvalidHookError,
  // ...
};
```

**这就是为什么：**
- 在事件处理器、setTimeout、async 函数中调用 hook 会报错
- 因为那时 `ReactSharedInternals.H = ContextOnlyDispatcher`

### 6.3 `useState` 完全解析

#### 6.3.1 Mount（首次渲染）

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:1948-1960`

```javascript
function mountState<S>(initialState): [S, Dispatch<BasicStateAction<S>>] {
  // 1. 创建一个新的 Hook 节点
  const hook = mountWorkInProgressHook();
  
  // 2. 如果 initialState 是函数，调用它获取初始值
  // （这就是为什么 useState(() => expensiveInit()) 是懒初始化）
  
  // 3. 设置初始状态
  hook.memoizedState = hook.baseState = initialState;
  
  // 4. 创建更新队列
  const queue: UpdateQueue<S, A> = {
    pending: null,        // 环形链表，存放待处理的更新
    lanes: NoLanes,
    dispatch: null,      // setState 函数
    lastRenderedReducer: null,
    lastRenderedState: initialState,
  };
  hook.queue = queue;
  
  // 5. ★ 创建稳定的 dispatch 函数 ★
  // 关键：dispatch 被 bind 到当前的 fiber 和 queue
  const dispatch = dispatchSetState.bind(null, currentlyRenderingFiber, queue);
  queue.dispatch = dispatch;
  
  // 6. 返回 [state, setState]
  return [hook.memoizedState, dispatch];
}
```

**为什么 `setState` 引用永远不变？**

因为 `dispatchSetState.bind(null, fiber, queue)` 在 mount 时创建一次，之后始终返回同一个函数引用。这就是为什么你可以把它传给子组件而不导致重渲染。

#### 6.3.2 Update（更新渲染）

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:1962-1966`

```javascript
function updateState<S>(initialState): [S, Dispatch<BasicStateAction<S>>] {
  // ★ useState 的更新就是 useReducer 的更新！★
  return updateReducer(basicStateReducer, initialState);
}
```

**`basicStateReducer` — 处理函数式更新：**

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:1265-1268`

```javascript
function basicStateReducer<S>(state: S, action: BasicStateAction<S>): S {
  // 如果 action 是函数，调用它获取新状态
  // 否则直接使用 action 作为新状态
  return typeof action === 'function' ? action(state) : action;
}
```

**这就是 `setCount(c => c + 1)` 的工作原理！**

#### 6.3.3 `dispatchSetState` — 调用 setState 时发生了什么

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:3626-3726`

```javascript
function dispatchSetState<S, A>(
  fiber: Fiber,           // 当前组件的 Fiber
  queue: UpdateQueue,      // 状态更新队列
  action: A,              // 新值或 updater 函数
): void {
  // 1. 请求一个更新优先级（lane）
  const lane = requestUpdateLane(fiber);
  
  // 2. 创建 Update 对象
  const update: Update<S, A> = {
    lane,                  // 优先级
    revertLane: NoLane,
    gesture: null,
    action,                // 你传入的值或函数
    hasEagerState: false,
    eagerState: null,
    next: null,            // 环形链表指针
  };

  // 3. ★★★ Eager Bypass 优化 ★★★
  if (fiber.lanes === NoLanes && alternate.lanes === NoLanes) {
    // 队列为空，尝试提前计算新状态
    const currentState = queue.lastRenderedState;
    const eagerState = lastRenderedReducer(currentState, action);
    
    update.hasEagerState = true;
    update.eagerState = eagerState;
    
    // ★ 如果新状态和旧状态相同，直接跳过，不触发重渲染！★
    if (is(eagerState, currentState)) {
      enqueueConcurrentHookUpdateAndEagerlyBailout(fiber, queue, update);
      return false;  // ★ 不需要渲染 ★
    }
  }

  // 4. 将 update 加入队列
  const root = enqueueConcurrentHookUpdate(fiber, queue, update, lane);
  
  // 5. ★★★ 调度渲染 ★★★
  if (root !== null) {
    scheduleUpdateOnFiber(root, fiber, lane);  // → 进入渲染流程
    entangleTransitionUpdate(root, queue, lane);
    return true;
  }
}
```

**`setState` 流程总结：**
1. 创建 `Update` 对象，包含新值和优先级
2. **Eager Bypass**：如果队列为空，立即计算新状态；如果没变，直接返回
3. 将 `Update` 加入环形队列
4. 调用 `scheduleUpdateOnFiber` 调度渲染

#### 6.3.4 渲染时处理更新队列

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:1316-1500+`

```javascript
function updateReducerImpl(hook, current, reducer) {
  const queue = hook.queue;
  let baseQueue = hook.baseQueue;
  const pendingQueue = queue.pending;
  
  // 1. 合并 pending 队列到 baseQueue
  if (pendingQueue !== null) {
    if (baseQueue !== null) {
      // 合并两个环形链表
      const baseFirst = baseQueue.next;
      const pendingFirst = pendingQueue.next;
      baseQueue.next = pendingFirst;
      pendingQueue.next = baseFirst;
    }
    current.baseQueue = baseQueue = pendingQueue;
    queue.pending = null;  // 清空 pending
  }
  
  // 2. 遍历队列，应用更新
  let newState = baseState;
  let update = first;
  do {
    const updateLane = update.lane;
    
    // 3. 检查优先级：只应用当前渲染优先级范围内的更新
    let shouldSkipUpdate = !isSubsetOfLanes(renderLanes, updateLane);
    
    if (shouldSkipUpdate) {
      // 优先级不够，跳过但保留
      // （下次高优先级渲染时会重新处理）
    } else {
      // 4. 应用更新
      newState = reducer(newState, update.action);
    }
    update = update.next;
  } while (update !== first);
  
  // 5. 保存结果
  hook.memoizedState = newState;
  
  return [newState, dispatch];
}
```

### 6.4 `useEffect` 完全解析

#### 6.4.1 Effect 数据结构

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:223-229`

```javascript
type Effect = {
  tag: HookFlags,           // 标记（是否有变化、是 passive 还是 layout）
  inst: EffectInstance,     // 效果实例（存放 destroy 函数）
  create: () => (() => void) | void,  // 你写的 effect 函数
  deps: Array<mixed> | void | null,   // 依赖数组
  next: Effect,             // 环形链表指针
};

type EffectInstance = {
  destroy: void | (() => void),  // cleanup 函数
};
```

#### 6.4.2 Mount（首次渲染）

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:2697-2719`

```javascript
function mountEffect(create, deps) {
  // 调用通用的 mountEffectImpl，传入 PassiveEffect 标志
  mountEffectImpl(
    PassiveEffect | PassiveStaticEffect,  // 标记为 passive effect
    HookPassive,
    create,
    deps,
  );
}

function mountEffectImpl(fiberFlags, hookFlags, create, deps) {
  const hook = mountWorkInProgressHook();
  const nextDeps = deps === undefined ? null : deps;
  
  // ★ 标记 Fiber 需要在 commit 阶段处理 ★
  currentlyRenderingFiber.flags |= fiberFlags;
  
  // 创建 Effect 对象，加入链表
  hook.memoizedState = pushSimpleEffect(
    HookHasEffect | hookFlags,   // 首次渲染总是有 effect
    createEffectInstance(),      // { destroy: undefined }
    create,
    nextDeps,
  );
}
```

**`pushSimpleEffect` 和 `pushEffectImpl` — 构建 Effect 链表：**

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:2588-2622`

```javascript
function pushSimpleEffect(tag, inst, create, deps): Effect {
  const effect = {
    tag, create, deps, inst,
    next: null,
  };
  return pushEffectImpl(effect);  // 加入 fiber.updateQueue.lastEffect 环形链表
}

function pushEffectImpl(effect): Effect {
  let componentUpdateQueue = currentlyRenderingFiber.updateQueue;
  if (componentUpdateQueue === null) {
    componentUpdateQueue = createFunctionComponentUpdateQueue();
    currentlyRenderingFiber.updateQueue = componentUpdateQueue;
  }
  
  const lastEffect = componentUpdateQueue.lastEffect;
  if (lastEffect === null) {
    // 第一个 effect
    componentUpdateQueue.lastEffect = effect.next = effect;
  } else {
    // 追加到链表末尾
    const firstEffect = lastEffect.next;
    lastEffect.next = effect;
    effect.next = firstEffect;
    componentUpdateQueue.lastEffect = effect;
  }
  return effect;
}
```

#### 6.4.3 Update（更新渲染）

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:2721-2726`

```javascript
function updateEffect(create, deps) {
  updateEffectImpl(PassiveEffect, HookPassive, create, deps);
}

function updateEffectImpl(fiberFlags, hookFlags, create, deps) {
  const hook = updateWorkInProgressHook();
  const nextDeps = deps === undefined ? null : deps;
  const effect = hook.memoizedState;  // 上次的 effect
  const inst = effect.inst;
  
  if (currentHook !== null) {
    if (nextDeps !== null) {
      const prevEffect = currentHook.memoizedState;
      const prevDeps = prevEffect.deps;
      
      // ★★★ 依赖比较 ★★★
      if (areHookInputsEqual(nextDeps, prevDeps)) {
        // 依赖没变，复用旧的 effect，不加 HookHasEffect 标记
        hook.memoizedState = pushSimpleEffect(hookFlags, inst, create, nextDeps);
        return;  // ★ 不需要重新执行 ★
      }
    }
  }
  
  // 依赖变了，标记需要重新执行
  currentlyRenderingFiber.flags |= fiberFlags;
  
  hook.memoizedState = pushSimpleEffect(
    HookHasEffect | hookFlags,  // ★ 加上 HasEffect 标记 ★
    inst,
    create,
    nextDeps,
  );
}
```

**`areHookInputsEqual` — 依赖比较算法：**

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:456-503`

```javascript
function areHookInputsEqual(nextDeps, prevDeps): boolean {
  // 1. 如果上次没有 deps，报错（不应该发生）
  if (prevDeps === null) {
    console.error('%s received a final argument during this render...');
    return false;
  }
  
  // 2. 逐个比较，使用 Object.is
  for (let i = 0; i < prevDeps.length && i < nextDeps.length; i++) {
    if (is(nextDeps[i], prevDeps[i])) {
      continue;
    }
    return false;  // 有一个不等就返回 false
  }
  return true;  // 全部相等
}
```

**注意：**
- 使用 `Object.is` 比较，不是 `===`
- `Object.is(NaN, NaN) === true`（与 `===` 不同）
- 不做深度比较！对象引用变了就算变
- `deps === undefined` 等同于 `deps = null`，每次都重新执行

#### 6.4.4 Commit 阶段执行 Effect

**源码位置：** `packages/react-reconciler/src/ReactFiberCommitEffects.js:140-246`

```javascript
export function commitHookEffectListMount(flags, finishedWork) {
  const updateQueue = finishedWork.updateQueue;
  const lastEffect = updateQueue.lastEffect;
  
  if (lastEffect !== null) {
    const firstEffect = lastEffect.next;
    let effect = firstEffect;
    
    do {
      // 只处理有对应标志的 effect
      if ((effect.tag & flags) === flags) {
        // ★ 执行 effect 创建函数 ★
        const create = effect.create;
        const inst = effect.inst;
        
        let destroy = create();  // 调用你写的函数
        inst.destroy = destroy;  // 保存 cleanup
      }
      effect = effect.next;
    } while (effect !== firstEffect);
  }
}
```

**Cleanup 执行（effect 销毁）：**

**源码位置：** `packages/react-reconciler/src/ReactFiberCommitEffects.js:248-302`

```javascript
export function commitHookEffectListUnmount(flags, finishedWork, nearestMountedAncestor) {
  const updateQueue = finishedWork.updateQueue;
  const lastEffect = updateQueue.lastEffect;
  
  if (lastEffect !== null) {
    const firstEffect = lastEffect.next;
    let effect = firstEffect;
    
    do {
      if ((effect.tag & flags) === flags) {
        // ★ 执行 cleanup 函数 ★
        const inst = effect.inst;
        const destroy = inst.destroy;
        if (destroy !== undefined) {
          inst.destroy = undefined;  // 清空
          safelyCallDestroy(finishedWork, nearestMountedAncestor, destroy);  // 调用 cleanup
        }
      }
      effect = effect.next;
    } while (effect !== firstEffect);
  }
}
```

### 6.5 `useCallback` 和 `useMemo` 完全解析

#### 6.5.1 useCallback

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:2923-2942`

```javascript
function mountCallback<T>(callback, deps): T {
  const hook = mountWorkInProgressHook();
  const nextDeps = deps === undefined ? null : deps;
  
  // 存储回调函数和依赖
  hook.memoizedState = [callback, nextDeps];
  return callback;  // 直接返回传入的函数
}

function updateCallback<T>(callback, deps): T {
  const hook = updateWorkInProgressHook();
  const nextDeps = deps === undefined ? null : deps;
  const prevState = hook.memoizedState;  // [prevCallback, prevDeps]
  
  if (nextDeps !== null) {
    const prevDeps = prevState[1];
    // ★ 依赖比较 ★
    if (areHookInputsEqual(nextDeps, prevDeps)) {
      return prevState[0];  // 依赖没变，返回缓存的旧函数
    }
  }
  
  // 依赖变了，存储新的
  hook.memoizedState = [callback, nextDeps];
  return callback;  // 返回新函数
}
```

**`useCallback` 本质：**
- 只是一个缓存层，存储 `[fn, deps]`
- 依赖不变时返回旧函数引用
- **不会阻止组件重渲染**，只是保持函数引用稳定
- 用于优化：避免子组件因回调引用变化而重渲染

#### 6.5.2 useMemo

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:2944-2988`

```javascript
function mountMemo<T>(nextCreate, deps): T {
  const hook = mountWorkInProgressHook();
  const nextDeps = deps === undefined ? null : deps;
  
  const nextValue = nextCreate();  // ★ 首次渲染执行函数 ★
  hook.memoizedState = [nextValue, nextDeps];
  return nextValue;
}

function updateMemo<T>(nextCreate, deps): T {
  const hook = updateWorkInProgressHook();
  const nextDeps = deps === undefined ? null : deps;
  const prevState = hook.memoizedState;  // [prevValue, prevDeps]
  
  if (nextDeps !== null) {
    const prevDeps = prevState[1];
    if (areHookInputsEqual(nextDeps, prevDeps)) {
      return prevState[0];  // 依赖没变，返回缓存的值
    }
  }
  
  // 依赖变了，重新计算
  const nextValue = nextCreate();  // ★ 重新执行函数 ★
  hook.memoizedState = [nextValue, nextDeps];
  return nextValue;
}
```

**`useMemo` vs `useCallback`：**
- 结构完全相同
- `useCallback(fn, deps)` ≡ `useMemo(() => fn, deps)`
- 区别：`useMemo` 缓存**计算结果**，`useCallback` 缓存**函数本身**

### 6.6 `useRef` 完全解析

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:2628-2638`

```javascript
function mountRef<T>(initialValue: T): {current: T} {
  const hook = mountWorkInProgressHook();
  const ref = {current: initialValue};  // 创建可变对象
  hook.memoizedState = ref;             // 存储
  return ref;
}

function updateRef<T>(initialValue: T): {current: T} {
  const hook = updateWorkInProgressHook();
  return hook.memoizedState;  // ★ 忽略参数，直接返回存储的对象 ★
}
```

**`useRef` 特性：**
- 返回同一个对象引用（永远不会变）
- `.current` 的变化不会触发重渲染
- 用于：
  - 访问 DOM 元素
  - 存储不需要触发渲染的可变值
  - 跨渲染持久化数据

### 6.7 `useContext` 完全解析

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js`（readContext 实现）

```javascript
// Dispatcher 中的实现
useContext: readContext,  // mount 和 update 都一样

function readContext(context) {
  const value = readContext(context);  // 从 Fiber 树向上查找 Provider
  return value;
}
```

**工作原理：**
1. `Context.Provider` 将值存放在 Fiber 上
2. `useContext` 消费者沿 Fiber 树向上查找最近的 Provider
3. 当 Provider 值变化时，所有消费者组件都会重渲染
4. **不受 `React.memo` 保护**（因为是从外部读取的）

### 6.8 `useReducer` 完全解析

**源码位置：** `packages/react-reconciler/src/ReactFiberHooks.js:1270-1314`

```javascript
function mountReducer<S, I, A>(reducer, initialArg, init?) {
  const hook = mountWorkInProgressHook();
  
  // 计算初始状态
  let initialState;
  if (init !== undefined) {
    initialState = init(initialArg);  // 懒初始化
  } else {
    initialState = initialArg as any as S;
  }
  
  hook.memoizedState = hook.baseState = initialState;
  
  // 创建更新队列（和 useState 一样的结构）
  const queue: UpdateQueue<S, A> = {
    pending: null,
    lanes: NoLanes,
    dispatch: null,
    lastRenderedReducer: reducer,  // ★ 存储用户提供的 reducer ★
    lastRenderedState: initialState,
  };
  hook.queue = queue;
  
  const dispatch = dispatchReducerAction.bind(null, currentlyRenderingFiber, queue);
  queue.dispatch = dispatch;
  
  return [hook.memoizedState, dispatch];
}
```

**`useState` vs `useReducer`：**
- `useState` 内部使用 `basicStateReducer`（处理值或函数）
- `useReducer` 使用用户提供的 reducer
- 底层数据结构和更新机制完全相同

---

## 7. 更新流程：从 setState 到屏幕刷新

### 7.1 完整流程图

```
用户交互（点击、输入等）
    ↓
事件处理器执行
    ↓
setState(newValue) / dispatch({type: 'xxx'})
    ↓
dispatchSetState(fiber, queue, action)
    ↓
requestUpdateLane(fiber)  — 获取优先级
    ↓
创建 Update 对象 { lane, action, ... }
    ↓
[可选] Eager Bypass：提前计算，可能跳过
    ↓
enqueueConcurrentHookUpdate()  — 加入更新队列
    ↓
scheduleUpdateOnFiber(root, fiber, lane)
    ↓
markRootUpdated(root, lane)  — 标记根有更新
    ↓
ensureRootIsScheduled(root)  — 确保 Scheduler 已调度
    ↓
Scheduler 安排回调（requestIdleCallback / MessageChannel / setTimeout）
    ↓
═══════════════════════════════════════
        浏览器空闲 / 任务到期
═══════════════════════════════════════
    ↓
performWorkOnRoot(root, lanes)
    ↓
renderRootSync / renderRootConcurrent
    ↓
═══════════════════════════════════════
           渲染阶段（可中断）
═══════════════════════════════════════
    ↓
workLoop:
  while (workInProgress !== null && !shouldYield()) {
    performUnitOfWork(workInProgress);
  }
    ↓
performUnitOfWork:
  beginWork(current, workInProgress)
    ↓
  [FunctionComponent] → renderWithHooks()
    ↓
    执行你的组件函数
    ↓
    调用 hooks（useState 返回新值，useEffect 记录 effect）
    ↓
  [HostComponent] → completeWork()
    ↓
    创建/更新 DOM 元素（但不插入文档）
    ↓
协调子元素（diff 算法，标记 Placement/Update/Deletion）
    ↓
═══════════════════════════════════════
         渲染完成，生成 workInProgress 树
═══════════════════════════════════════
    ↓
commitRoot(root)
    ↓
═══════════════════════════════════════
          提交阶段（同步，不可中断）
═══════════════════════════════════════
    ↓
1. BeforeMutation 阶段
   - getSnapshotBeforeUpdate
   - 准备 DOM 变更
   
    ↓
2. Mutation 阶段（真正的 DOM 操作！）
   ├─ 清理：removeChild() 删除旧节点
   ├─ 插入：appendChild() / insertBefore() 添加新节点
   └─ 更新：updateDOMProperties() 更新属性
   
    ↓
3. Layout 阶段
   ├─ commitAttachRef() → ref.current = domElement
   ├─ useLayoutEffect 同步执行
   └─ componentDidMount / componentDidUpdate
   
    ↓
4. 交换树：root.current = finishedWork
    
    ↓
5. 调度 Passive Effects
   scheduleCallback(NormalPriority, flushPassiveEffects)
   
    ↓
═══════════════════════════════════════
        浏览器绘制（Paint）
═══════════════════════════════════════
    ↓
flushPassiveEffects()  — 浏览器绘制后执行
    ↓
1. 执行所有 cleanup（上次的 useEffect 返回函数）
2. 执行所有 useEffect 回调
    ↓
═══════════════════════════════════════
           屏幕更新完成！
═══════════════════════════════════════
```

### 7.2 关键时间点

| 阶段 | 是否可中断 | 是否操作 DOM | 用户可见 |
|------|-----------|-------------|---------|
| 事件处理 | 否 | 否 | - |
| setState 调度 | 否 | 否 | - |
| 渲染阶段 | **是**（并发模式） | **否** | - |
| Mutation 阶段 | **否** | **是** | 还没绘制 |
| Layout 阶段 | **否** | 可能（ref） | 还没绘制 |
| 浏览器绘制 | - | - | **用户看到更新** |
| Passive Effects | 否 | 可能 | 已绘制 |

---

## 8. 完整生命周期图

### 8.1 函数组件生命周期

```
                    ┌─────────────────────────────────────┐
                    │         组件函数执行                 │
                    │  (由 renderWithHooks 调用)          │
                    └──────────────┬──────────────────────┘
                                   │
           ┌───────────────────────┼───────────────────────┐
           ▼                       ▼                       ▼
    ┌──────────────┐       ┌──────────────┐       ┌──────────────┐
    │   useState   │       │   useEffect  │       │  useCallback  │
    │  useMemo     │       │ useLayoutEff │       │    useRef     │
    │  useReducer  │       │ useInsertion │       │  useContext   │
    └──────┬───────┘       └──────┬───────┘       └──────┬───────┘
           │                      │                      │
           ▼                      ▼                      ▼
    ┌──────────────┐       ┌──────────────┐       ┌──────────────┐
    │ 返回状态值    │       │ 记录 effect  │       │ 返回缓存值   │
    │ 创建更新队列  │       │ 到链表      │       │ 或稳定引用   │
    └──────────────┘       └──────┬───────┘       └──────────────┘
                                  │
                                  ▼
                    ┌─────────────────────────────────────┐
                    │         组件函数返回 JSX             │
                    └──────────────┬──────────────────────┘
                                   │
                                   ▼
                    ┌─────────────────────────────────────┐
                    │      reconcileChildren (协调)        │
                    │    Diff 算法，标记 Fiber flags       │
                    └──────────────┬──────────────────────┘
                                   │
                                   ▼
                    ┌─────────────────────────────────────┐
                    │        completeWork (完成)           │
                    │   创建 DOM 元素（不插入文档）        │
                    └──────────────┬──────────────────────┘
                                   │
           ┌───────────────────────┴───────────────────────┐
           ▼                                               ▼
    ┌──────────────┐                               ┌──────────────┐
    │ Mutation 阶段│                               │ Layout 阶段  │
    │              │                               │              │
    │ • 插入 DOM   │                               │ • ref 绑定   │
    │ • 删除 DOM   │                               │ • useLayout  │
    │ • 更新属性   │                               │   Effect     │
    └──────────────┘                               └──────┬───────┘
                                                           │
                                                           ▼
                                                   ┌──────────────┐
                                                   │ 浏览器绘制   │
                                                   │  (Paint)     │
                                                   └──────┬───────┘
                                                          │
                                                          ▼
                                                   ┌──────────────┐
                                                   │ Passive 阶段  │
                                                   │              │
                                                   │ • useEffect  │
                                                   │   cleanup    │
                                                   │ • useEffect  │
                                                   │   执行       │
                                                   └──────────────┘
```

### 8.2 Hooks 调用顺序示例

```jsx
function MyComponent({ id }) {
  const [count, setCount] = useState(0);     // Hook #0
  const [name, setName] = useState('');      // Hook #1
  
  useEffect(() => {                          // Hook #2
    console.log('count changed:', count);
  }, [count]);
  
  const handleClick = useCallback(() => {     // Hook #3
    setCount(c => c + 1);
  }, []);
  
  const doubleCount = useMemo(() => {        // Hook #4
    return count * 2;
  }, [count]);
  
  const inputRef = useRef(null);             // Hook #5
  
  return (
    <div>
      <input ref={inputRef} />
      <button onClick={handleClick}>
        {name}: {doubleCount}
      </button>
    </div>
  );
}
```

**对应的 Fiber Hook 链表：**

```
fiber.memoizedState
    │
    ▼
┌─────────────────────────────────────────────────────────────┐
│ Hook #0: useState(0)                                        │
│ memoizedState: 0                                           │
│ queue: { pending: null, dispatch: setCount }               │
└─────────────────────────────────────────────────────────────┘
    │ next
    ▼
┌─────────────────────────────────────────────────────────────┐
│ Hook #1: useState('')                                       │
│ memoizedState: ''                                          │
│ queue: { pending: null, dispatch: setName }                │
└─────────────────────────────────────────────────────────────┘
    │ next
    ▼
┌─────────────────────────────────────────────────────────────┐
│ Hook #2: useEffect(fn, [count])                             │
│ memoizedState: Effect {                                     │
│   tag: HookHasEffect | HookPassive,                         │
│   create: fn,                                               │
│   deps: [count],                                            │
│   inst: { destroy: undefined }                              │
│ }                                                           │
└─────────────────────────────────────────────────────────────┘
    │ next
    ▼
┌─────────────────────────────────────────────────────────────┐
│ Hook #3: useCallback(fn, [])                                │
│ memoizedState: [handleClick, []]                            │
└─────────────────────────────────────────────────────────────┘
    │ next
    ▼
┌─────────────────────────────────────────────────────────────┐
│ Hook #4: useMemo(fn, [count])                               │
│ memoizedState: [doubleCount, [count]]                       │
└─────────────────────────────────────────────────────────────┘
    │ next
    ▼
┌─────────────────────────────────────────────────────────────┐
│ Hook #5: useRef(null)                                       │
│ memoizedState: { current: null }                            │
└─────────────────────────────────────────────────────────────┘
    │ next
    ▼
   null
```

**这就是为什么 Hooks 顺序不能变！** 每次渲染都必须按相同顺序调用相同数量的 hooks，否则会拿到错误的 Hook 节点。

---

## 附录：关键文件索引

| 文件 | 作用 |
|------|------|
| `packages/react/src/ReactHooks.js` | Hooks 公共 API（useState, useEffect 等） |
| `packages/react/src/jsx/ReactJSXElement.js` | React.createElement / jsx() 实现 |
| `packages/react-reconciler/src/ReactFiberHooks.js` | **Hooks 核心实现**（~5000 行） |
| `packages/react-reconciler/src/ReactFiberBeginWork.js` | 渲染阶段开始（beginWork） |
| `packages/react-reconciler/src/ReactFiberCompleteWork.js` | 渲染阶段完成（completeWork） |
| `packages/react-reconciler/src/ReactFiberCommitWork.js` | 提交阶段（DOM 操作） |
| `packages/react-reconciler/src/ReactFiberCommitEffects.js` | Effect 执行（commitHookEffectListMount/Unmount） |
| `packages/react-reconciler/src/ReactFiberWorkLoop.js` | 工作循环、调度（scheduleUpdateOnFiber） |
| `packages/react-reconciler/src/ReactFiberReconciler.js` | createContainer, updateContainer |
| `packages/react-dom/src/client/ReactDOMRoot.js` | createRoot, ReactDOMRoot.render |
| `packages/react-dom-bindings/src/client/ReactFiberConfigDOM.js` | **真实 DOM 操作**（createElement, appendChild 等） |

---

## 总结：React 的本质

```
┌─────────────────────────────────────────────────────────────────┐
│                        你的 React 代码                          │
│                                                                 │
│  function App() {                                              │
│    const [count, setCount] = useState(0);                       │
│    return <button onClick={() => setCount(c => c + 1)}>        │
│      {count}                                                   │
│    </button>;                                                  │
│  }                                                             │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼ 编译（JSX Transform）
┌─────────────────────────────────────────────────────────────────┐
│  function App() {                                              │
│    const [count, setCount] = useState(0);                       │
│    return React.createElement('button', {                      │
│      onClick: () => setCount(c => c + 1)                      │
│    }, count);                                                  │
│  }                                                             │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼ 首次渲染（createRoot → render）
┌─────────────────────────────────────────────────────────────────┐
│  1. 创建 FiberRoot 和 Fiber 树                                 │
│  2. 执行 App() 函数                                            │
│  3. useState(0) → 创建 Hook { memoizedState: 0, queue: {...} } │
│  4. 返回 Element { type: 'button', props: {...} }              │
│  5. completeWork → document.createElement('button')             │
│  6. document.createTextNode('0')                               │
│  7. button.appendChild(textNode)                              │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼ 点击按钮
┌─────────────────────────────────────────────────────────────────┐
│  1. 事件触发（委托在 root 上）                                  │
│  2. onClick handler 执行                                       │
│  3. setCount(c => c + 1)                                       │
│  4. dispatchSetState(fiber, queue, c => c + 1)                 │
│  5. 创建 Update { action: c => c + 1, lane: ... }              │
│  6. Eager Bypass: 0 → 1，状态变了，继续                        │
│  7. enqueueConcurrentHookUpdate → 加入队列                     │
│  8. scheduleUpdateOnFiber → 调度渲染                           │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼ 重新渲染
┌─────────────────────────────────────────────────────────────────┐
│  1. 执行 App() 函数（再次！）                                   │
│  2. useState → updateState → updateReducer                     │
│  3. 遍历更新队列，应用 c => c + 1                              │
│  4. 返回新状态 1                                                │
│  5. 返回 Element { type: 'button', props: {...} }              │
│  6. Diff: 文本节点从 '0' 变为 '1' → 标记 Update                │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼ 提交阶段
┌─────────────────────────────────────────────────────────────────┐
│  1. Mutation: textNode.nodeValue = '1'                         │
│  2. Layout: （无）                                             │
│  3. 浏览器绘制                                                 │
│  4. Passive: useEffect cleanup / execute                       │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼ 用户看到
┌─────────────────────────────────────────────────────────────────┐
│                                                                 │
│                     [ 1 ]  ← 按钮显示 1                         │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

**React 不是魔法。它是：**
1. **数据结构**：Fiber 树 + Hook 链表 + Update 队列
2. **调度器**：优先级驱动的任务调度
3. **递归**：深度优先遍历 Fiber 树，执行组件函数
4. **Diff 算法**：比较新旧 Element 树，标记变更
5. **DOM 操作**：最终调用 `createElement`、`appendChild`、`removeChild`、`setAttribute` 等原生 API

**每一行 React 代码，最终都对应着清晰的 JavaScript 和 DOM 操作。没有黑盒。**
