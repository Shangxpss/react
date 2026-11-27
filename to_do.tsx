/**
 * ╔═══════════════════════════════════════════════════════════════════════════╗
 * ║  REACT INTERNALS LEARNING TO-DO APP                                      ║
 * ║                                                                           ║
 * ║  This is NOT just a To-Do app. It's a LIVING TEXTBOOK of React internals.║
 * ║  Every line of code here links to the actual React 19.3.0 source.         ║
 * ║                                                                           ║
 * ║  HOW TO USE:                                                              ║
 * ║  1. Read each section's header comment - it explains the concept          ║
 * ║  2. Look at the [SOURCE] links - they point to real files in packages/    ║
 * ║  3. Run the app and interact - see concepts in action                      ║
 * ║  4. Toggle "Show Internals" panels to see what React does behind scenes   ║
 * ╚═══════════════════════════════════════════════════════════════════════════╝
 */

// ============================================================================
// SECTION 0: IMPORTS - Where do these come from?
// ============================================================================
//
// When you write: import { useState } from 'react'
// 
// [SOURCE] packages/react/src/ReactHooks.js:24-42
//   → resolveDispatcher() reads ReactSharedInternals.H
//   → Returns dispatcher.useState()
//
// The dispatcher changes based on context:
//   - Mount phase: HooksDispatcherOnMount     [SOURCE] ReactFiberHooks.js:3926
//   - Update phase: HooksDispatcherOnUpdate   [SOURCE] ReactFiberHooks.js:3954  
//   - Outside component: ContextOnlyDispatcher [SOURCE] ReactFiberHooks.js:3898
//     → All hooks throw "Invalid hook call" error!
//

import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useReducer,
  useContext,
  createContext,
  memo,
  useTransition,
  useDeferredValue,
  startTransition,
  type Dispatch,
  type SetStateAction,
} from 'react';

// ============================================================================
// TYPE DEFINITIONS
// ============================================================================

type TodoId = string;
type TodoStatus = 'pending' | 'in-progress' | 'completed';
type Priority = 'low' | 'medium' | 'high';
type Category = 'work' | 'personal' | 'learning' | 'health';

interface Todo {
  id: TodoId;
  title: string;
  description?: string;
  status: TodoStatus;
  priority: Priority;
  category: Category;
  createdAt: number;       // Date.now() timestamp
  completedAt?: number;
  tags: string[];
}

interface FilterState {
  search: string;
  status: TodoStatus | 'all';
  category: Category | 'all';
  priority: Priority | 'all';
}

// ============================================================================
// SECTION 1: useReducer - Complex State Management
// ============================================================================
//
// 📖 CONCEPT: useReducer is useState's big brother
//
// When you call useState(0), internally React calls:
//   [SOURCE] packages/react-reconciler/src/ReactFiberHooks.js:1962-1966
//   function updateState(initialState) {
//     return updateReducer(basicStateReducer, initialState);
//   }
//
// basicStateReducer is just:
//   [SOURCE] packages/react-reconciler/src/ReactFiberHooks.js:1265-1268
//   function basicStateReducer(state, action) {
//     return typeof action === 'function' ? action(state) : action;
//   }
//
// So useState IS useReducer with a simple reducer!
// useReducer gives you more control over complex state transitions.
//
// 🔧 DATA STRUCTURE created by useReducer:
// ┌─────────────────────────────────────────────┐
// │ Hook on fiber.memoizedState                │
// │ ├── memoizedState: current state           │
// │ ├── queue: UpdateQueue (circular linked list)│
// │ │   └── pending: Update → Update → Update  │
// └─────────────────────────────────────────────┘

type TodosAction =
  | { type: 'ADD'; payload: Omit<Todo, 'id' | 'createdAt'> }
  | { type: 'DELETE'; payload: TodoId }
  | { type: 'UPDATE_STATUS'; payload: { id: TodoId; status: TodoStatus } }
  | { type: 'UPDATE_TODO'; payload: Partial<Todo> & { id: TodoId } }
  | { type: 'BATCH_DELETE'; payload: TodoId[] }
  | { type: 'CLEAR_COMPLETED' };

function todosReducer(state: Todo[], action: TodosAction): Todo[] {
  // [SOURCE] packages/react-reconciler/src/ReactFiberHooks.js:1316-1500
  // updateReducerImpl walks through the circular update queue and applies each one
  
  switch (action.type) {
    case 'ADD':
      const newTodo: Todo = {
        ...action.payload,
        id: crypto.randomUUID(),
        createdAt: Date.now(),
      };
      return [...state, newTodo];

    case 'DELETE':
      return state.filter(todo => todo.id !== action.payload);

    case 'UPDATE_STATUS':
      return state.map(todo =>
        todo.id === action.payload.id
          ? { ...todo, status: action.payload.status, completedAt: action.payload.status === 'completed' ? Date.now() : undefined }
          : todo
      );

    case 'UPDATE_TODO':
      return state.map(todo =>
        todo.id === action.payload.id ? { ...todo, ...action.payload } : todo
      );

    case 'BATCH_DELETE':
      const idsToDelete = new Set(action.payload);
      return state.filter(todo => !idsToDelete.has(todo.id));

    case 'CLEAR_COMPLETED':
      return state.filter(todo => todo.status !== 'completed');

    default:
      return state;
  }
}

// ============================================================================
// SECTION 2: useContext - Cross-Component State Sharing
// ============================================================================
//
// 📖 CONCEPT: Context bypasses prop drilling
//
// Without Context: App → TodoList → TodoItem → DeleteButton (needs onDelete prop)
// With Context: Any descendant can consume directly
//
// 🔧 HOW IT WORKS INTERNALLY:
// [SOURCE] packages/react-reconciler/src/ReactFiberNewContext.js
//   - pushProvider(): Stores value on fiber.memoizedProps
//   - readContext(): Walks up fiber tree to find nearest Provider
//   - Uses breadth-first search up the tree

interface ThemeContextType {
  isDarkMode: boolean;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType>({ isDarkMode: false, toggleTheme: () => {} });
const TodoDispatchContext = createContext<Dispatch<TodosAction>>(() => {});

// ============================================================================
// SECTION 3: Custom Hook - useLocalStorage
// ============================================================================
//
// 📖 CONCEPT: Building your own hook from primitives
//
// Rules of custom hooks:
// 1. Name must start with "use" (convention + lint rule)
// 2. Can call other hooks inside
// 3. Return whatever you want
//
// 🔧 WHY CUSTOM HOOKS WORK:
// [SOURCE] packages/react-reconciler/src/ReactFiberHooks.js:505-634
// renderWithHooks sets currentlyRenderingFiber before calling your component.
// Since custom hooks are called DURING component execution, they share the same
// fiber and can add their own hooks to the linked list!

function useLocalStorage<T>(key: string, initialValue: T): [T, (value: SetStateAction<T>) => void] {
  // ★ useState with lazy initializer ★
  // [SOURCE] packages/react-reconciler/src/ReactFiberHooks.js:1948-1960
  // mountState checks if initialState is function, calls it only once
  
  const [storedValue, setStoredValue] = useState<T>(() => {
    try {
      const item = window.localStorage.getItem(key);
      return item ? JSON.parse(item) : initialValue;
    } catch {
      return initialValue;
    }
  });

  // ★ useEffect for side effects ★
  // [SOURCE] packages/react-reconciler/src/ReactFiberHooks.js:2697-2719
  // Creates Effect object stored on fiber.updateQueue.lastEffect (circular list)
  
  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(storedValue));
    } catch (error) {
      console.error(`Error setting localStorage key "${key}":`, error);
    }
  }, [key, storedValue]);

  return [storedValue, setStoredValue];
}

// ============================================================================
// SECTION 4: Custom Hook - useTodos (Composition Pattern)
// ============================================================================
//
// 📖 CONCEPT: Composing multiple hooks into domain-specific logic

function useTodos() {
  const [todos, dispatch] = useReducer(todosReducer, [], () => []);
  const [persistedTodos, setPersistedTodos] = useLocalStorage<Todo[]>('react-internals-todos', []);

  useEffect(() => {
    if (todos.length > 0 || persistedTodos.length > 0) {
      setPersistedTodos(todos);
    }
  }, [todos]);

  const initialized = useRef(false);

  // ★ useMemo - Memoizing expensive computations ★
  // [SOURCE] packages/react-reconciler/src/ReactFiberHooks.js:2944-2988
  const stats = useMemo(() => {
    const total = todos.length;
    const completed = todos.filter(t => t.status === 'completed').length;
    const pending = todos.filter(t => t.status === 'pending').length;
    const inProgress = todos.filter(t => t.status === 'in-progress').length;
    
    const byCategory = todos.reduce((acc, todo) => {
      acc[todo.category] = (acc[todo.category] || 0) + 1;
      return acc;
    }, {} as Record<Category, number>);

    const byPriority = todos.reduce((acc, todo) => {
      acc[todo.priority] = (acc[todo.priority] || 0) + 1;
      return acc;
    }, {} as Record<Priority, number>);

    return { total, completed, pending, inProgress, completionRate: total > 0 ? Math.round((completed / total) * 100) : 0, byCategory, byPriority };
  }, [todos]);

  // ★ useCallback - Stable function references ★
  // [SOURCE] packages/react-reconciler/src/ReactFiberHooks.js:2923-2942
  // ⚠️ useCallback(fn, []) ≡ useMemo(() => fn, []) — same implementation!
  
  const addTodo = useCallback((todo: Omit<Todo, 'id' | 'createdAt'>) => {
    dispatch({ type: 'ADD', payload: todo });
  }, []);

  const deleteTodo = useCallback((id: TodoId) => {
    dispatch({ type: 'DELETE', payload: id });
  }, []);

  const updateStatus = useCallback((id: TodoId, status: TodoStatus) => {
    dispatch({ type: 'UPDATE_STATUS', payload: { id, status } });
  }, []);

  const batchDelete = useCallback((ids: TodoId[]) => {
    dispatch({ type: 'BATCH_DELETE', payload: ids });
  }, []);

  const clearCompleted = useCallback(() => {
    dispatch({ type: 'CLEAR_COMPLETED' });
  }, []);

  return { todos, stats, addTodo, deleteTodo, updateStatus, batchDelete, clearCompleted };
}

// ============================================================================
// SECTION 5: Components - How React Processes Your JSX
// ============================================================================
//
// 📖 WHAT HAPPENS WHEN YOU WRITE A COMPONENT:
//
// Your code:  function App() { return <div>Hello</div>; }
// After JSX Transform:  return React.createElement('div', null, 'Hello');
// [SOURCE] packages/react/src/jsx/ReactJSXElement.js:170-238
//
// During Render Phase:
// [SOURCE] packages/react-reconciler/src/ReactFiberBeginWork.js:1450-1559
//   1. renderWithHooks(current, workInProgress, Component, props, lanes)
//      → Sets currentlyRenderingFiber = workInProgress
//      → CALLS YOUR FUNCTION Component(props) ← YOU ARE HERE
//      → Your useState calls add hooks to fiber.memoizedState linked list
//   2. reconcileChildren() — Diff algorithm compares old vs new element tree

// ============================================================================
// MEMO PATTERN: Skip re-rendering when props haven't changed
// ============================================================================
//
// 📖 CONCEPT: React.memo is a HOC that shallow-compares props
// [SOURCE] packages/react/src/ReactMemo.js
// ⚠️ React.memo ONLY checks props, NOT state or context changes!

interface TodoItemProps {
  todo: Todo;
  onUpdateStatus: (id: TodoId, status: TodoStatus) => void;
  onDelete: (id: TodoId) => void;
  isDarkMode: boolean;
}

const TodoItem = memo(function TodoItem({ todo, onUpdateStatus, onDelete, isDarkMode }: TodoItemProps) {
  // ★ useRef - Persistent mutable value across renders ★
  // [SOURCE] packages/react-reconciler/src/ReactFiberHooks.js:2628-2638
  // Changing ref.current does NOT trigger re-render!
  const itemRef = useRef<HTMLDivElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(todo.title);

  // ★ useEffect - Side effects after render ★
  // [SOURCE] packages/react-reconciler/src/ReactFiberHooks.js:2697-2719
  useEffect(() => {
    if (isEditing && itemRef.current) {
      const input = itemRef.current.querySelector('input');
      input?.focus();
      input?.select();
    }
  }, [isEditing]);

  // Cleanup example
  useEffect(() => {
    let frameId: number = 0;
    return () => cancelAnimationFrame(frameId);
  }, []);

  const handleSave = () => {
    if (editTitle.trim()) { /* would update */ }
    setIsEditing(false);
  };

  const statusColors: Record<TodoStatus, string> = { pending: '#f59e0b', 'in-progress': '#3b82f6', completed: '#10b981' };
  const priorityIcons: Record<Priority, string> = { low: '🟢', medium: '🟡', high: '🔴' };

  return (
    <div ref={itemRef} style={{ ...styles.todoItem, backgroundColor: isDarkMode ? '#374151' : '#ffffff', borderLeftColor: statusColors[todo.status] }}>
      <button onClick={() => {
        const nextStatus: Record<TodoStatus, TodoStatus> = { pending: 'in-progress', 'in-progress': 'completed', completed: 'pending' };
        onUpdateStatus(todo.id, nextStatus[todo.status]);
      }} style={{ ...styles.statusButton, backgroundColor: statusColors[todo.status] }} aria-label={`Change status`}>
        {todo.status === 'completed' ? '✓' : '○'}
      </button>
      <div style={styles.todoContent}>
        {isEditing ? (
          <input type="text" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} onBlur={handleSave} onKeyDown={(e) => e.key === 'Enter' && handleSave()}
            style={{ ...styles.editInput, backgroundColor: isDarkMode ? '#4b5563' : '#f3f4f6', color: isDarkMode ? '#f9fafb' : '#111827' }} />
        ) : (
          <>
            <h4 style={{ ...styles.todoTitle, color: isDarkMode ? '#f9fafb' : '#111827', textDecoration: todo.status === 'completed' ? 'line-through' : 'none' }}
              onDoubleClick={() => setIsEditing(true)}>
              {priorityIcons[todo.priority]} {todo.title}
            </h4>
            {todo.description && <p style={{ ...styles.todoDescription, color: isDarkMode ? '#d1d5db' : '#6b7280' }}>{todo.description}</p>}
            <div style={styles.todoMeta}>
              <span style={styles.tag}>{todo.category}</span>
              {todo.tags.map(tag => <span key={tag} style={styles.tag}>#{tag}</span>)}
              <span style={styles.date}>{new Date(todo.createdAt).toLocaleDateString()}</span>
            </div>
          </>
        )}
      </div>
      <div style={styles.todoActions}>
        <button onClick={() => setIsEditing(true)} style={styles.actionButton} title="Edit">✏️</button>
        <button onClick={() => { if (confirm(`Delete "${todo.title}"?`)) onDelete(todo.id); }}
          style={{ ...styles.actionButton, color: '#ef4444' }} title="Delete">🗑️</button>
      </div>
    </div>
  );
}, (prevProps, nextProps) => prevProps.todo === nextProps.todo && prevProps.onUpdateStatus === nextProps.onUpdateStatus && prevProps.onDelete === nextProps.onDelete && prevProps.isDarkMode === nextProps.isDarkMode);

// ============================================================================
// THEME PROVIDER COMPONENT
// ============================================================================

function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [isDarkMode, setIsDarkMode] = useState(false);
  const toggleTheme = useCallback(() => setIsDarkMode(v => !v), []);
  return (
    <ThemeContext.Provider value={{ isDarkMode, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

function TodoDispatchProvider({ children, dispatch }: { children: React.ReactNode; dispatch: Dispatch<TodosAction> }) {
  return <TodoDispatchContext.Provider value={dispatch}>{children}</TodoDispatchContext.Provider>;
}

// ============================================================================
// MAIN APP COMPONENT
// ============================================================================

export default function ReactInternalsTodoApp() {
  // ---------------------------------------------------------------------------
  // STATE DECLARATIONS - Understanding Hook Ordering
  // ---------------------------------------------------------------------------
  // CRITICAL RULE: Hooks MUST be called in the same order every render!
  // Because hooks are stored as a LINKED LIST, not a map.
  // [SOURCE] packages/react-reconciler/src/ReactFiberHooks.js:983-1073
  // ---------------------------------------------------------------------------

  // Hook #0: Theme context consumer
  const { isDarkMode, toggleTheme } = useContext(ThemeContext);

  // Hook #1: useReducer for todos
  const { todos, stats, addTodo, deleteTodo, updateStatus, batchDelete, clearCompleted } = useTodos();

  // Hook #2: Filter state
  const [filters, setFilters] = useState<FilterState>({ search: '', status: 'all', category: 'all', priority: 'all' });

  // Hook #3: Form visibility
  const [showForm, setShowForm] = useState(false);

  // Hook #4: Selected items
  const [selectedIds, setSelectedIds] = useState<Set<TodoId>>(new Set());

  // Hook #5: Show internals mode
  const [showInternals, setShowInternals] = useState(false);

  // Hook #6: useTransition for concurrent features
  const [isPending] = useTransition();

  // Hook #7: Form state
  const [formData, setFormData] = useState({ title: '', description: '', priority: 'medium' as Priority, category: 'work' as Category, tags: '' });

  // ---------------------------------------------------------------------------
  // DERIVED STATE WITH useMemo
  // ---------------------------------------------------------------------------
  const filteredTodos = useMemo(() => {
    let result = todos;
    if (filters.search.trim()) {
      const query = filters.search.toLowerCase();
      result = result.filter(todo => todo.title.toLowerCase().includes(query) || todo.description?.toLowerCase().includes(query) || todo.tags.some(tag => tag.toLowerCase().includes(query)));
    }
    if (filters.status !== 'all') result = result.filter(todo => todo.status === filters.status);
    if (filters.category !== 'all') result = result.filter(todo => todo.category === filters.category);
    if (filters.priority !== 'all') result = result.filter(todo => todo.priority === filters.priority);
    return result;
  }, [todos, filters]);

  // useDeferredValue - shows old value while new value processes
  const deferredSearch = useDeferredValue(filters.search);

  // ---------------------------------------------------------------------------
  // EVENT HANDLERS WITH useCallback
  // ---------------------------------------------------------------------------
  const handleSearchChange = useCallback((value: string) => {
    // startTransition marks updates as lower priority
    // [SOURCE] packages/react/src/ReactStartTransition.js
    startTransition(() => { setFilters(prev => ({ ...prev, search: value })); });
  }, []);

  const handleFilterChange = useCallback(<K extends keyof FilterState>(key: K, value: FilterState[K]) => {
    setFilters(prev => ({ ...prev, [key]: value }));
  }, []);

  const toggleSelection = useCallback((id: TodoId) => {
    setSelectedIds(prev => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });
  }, []);

  const handleSubmit = useCallback((e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim()) return;
    addTodo({ title: formData.title.trim(), description: formData.description.trim() || undefined, priority: formData.priority, category: formData.category, tags: formData.tags.split(',').map(t => t.trim()).filter(Boolean), status: 'pending' });
    setFormData({ title: '', description: '', priority: 'medium', category: 'work', tags: '' });
    setShowForm(false);
  }, [formData, addTodo]);

  // ---------------------------------------------------------------------------
  // EFFECTS
  // ---------------------------------------------------------------------------

  // Document title effect - runs after paint (async)
  useEffect(() => {
    const incomplete = stats.total - stats.completed;
    document.title = incomplete > 0 ? `(${incomplete}) React Internals Todo` : '✅ React Internals Todo';
    return () => { document.title = 'React App'; };
  }, [stats.total, stats.completed]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '/') { e.preventDefault(); setShowInternals(v => !v); }
      if (e.key === 'Escape' && showForm) setShowForm(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showForm]);

  // ---------------------------------------------------------------------------
  // RENDER
  // ---------------------------------------------------------------------------

  return (
    <ThemeProvider>
      <div style={{ ...styles.appContainer, backgroundColor: isDarkMode ? '#111827' : '#f3f4f6', color: isDarkMode ? '#e5e7eb' : '#1f2937' }}>
        
        {/* ===== HEADER ===== */}
        <header style={{ ...styles.header, backgroundColor: isDarkMode ? '#1f2937' : '#ffffff' }}>
          <div style={styles.headerTop}>
            <h1 style={styles.headerTitle}><span style={styles.logo}>📝</span> React Internals Todo</h1>
            <div style={styles.headerActions}>
              <button onClick={toggleTheme} style={{ ...styles.iconButton, backgroundColor: isDarkMode ? '#374151' : '#e5e7eb' }} title="Toggle theme">
                {isDarkMode ? '☀️' : '🌙'}
              </button>
              <button onClick={() => setShowInternals(!showInternals)} style={{
                ...styles.iconButton, backgroundColor: showInternals ? '#dbeafe' : (isDarkMode ? '#374151' : '#e5e7eb'),
                border: showInternals ? '2px solid #3b82f6' : 'none',
              }} title="Toggle internals (Ctrl+/)">🔬</button>
            </div>
          </div>

          {/* Stats bar */}
          <div style={{ ...styles.statsBar, backgroundColor: isDarkMode ? '#374151' : '#f9fafb' }}>
            <div style={styles.stat}><span style={styles.statNumber}>{stats.total}</span><span style={styles.statLabel}>Total</span></div>
            <div style={styles.stat}><span style={{ ...styles.statNumber, color: '#f59e0b' }}>{stats.pending}</span><span style={styles.statLabel}>Pending</span></div>
            <div style={styles.stat}><span style={{ ...styles.statNumber, color: '#3b82f6' }}>{stats.inProgress}</span><span style={styles.statLabel}>In Progress</span></div>
            <div style={styles.stat}><span style={{ ...styles.statNumber, color: '#10b981' }}>{stats.completed}</span><span style={styles.statLabel}>Done</span></div>
            <div style={styles.progressBarContainer}>
              <div style={styles.progressLabel}>Progress</div>
              <div style={styles.progressBar}>
                <div style={{ ...styles.progressBarFill, width: `${stats.completionRate}%`, backgroundColor: stats.completionRate === 100 ? '#10b981' : '#3b82f6' }} />
              </div>
              <span style={styles.progressPercent}>{stats.completionRate}%</span>
            </div>
          </div>
        </header>

        {/* ===== CONTROLS ===== */}
        <div style={{ ...styles.controls, backgroundColor: isDarkMode ? '#1f2937' : '#ffffff' }}>
          {/* Search with transition */}
          <div style={styles.searchBox}>
            <span style={styles.searchIcon}>🔍</span>
            <input
              type="text"
              placeholder="Search todos..."
              value={filters.search}
              onChange={(e) => handleSearchChange(e.target.value)}
              style={{ ...styles.searchInput, backgroundColor: isDarkMode ? '#374151' : '#f3f4f6', color: isDarkMode ? '#f9fafb' : '#111827' }}
            />
            {isPending && <span style={styles.pendingIndicator}>⏳ Filtering...</span>}
          </div>

          {/* Filters */}
          <div style={styles.filters}>
            <select value={filters.status} onChange={(e) => handleFilterChange('status', e.target.value as FilterState['status'])}
              style={{ ...styles.select, backgroundColor: isDarkMode ? '#374151' : '#f3f4f6', color: isDarkMode ? '#f9fafb' : '#111827' }}>
              <option value="all">All Status</option>
              <option value="pending">Pending</option>
              <option value="in-progress">In Progress</option>
              <option value="completed">Completed</option>
            </select>

            <select value={filters.category} onChange={(e) => handleFilterChange('category', e.target.value as FilterState['category'])}
              style={{ ...styles.select, backgroundColor: isDarkMode ? '#374151' : '#f3f4f6', color: isDarkMode ? '#f9fafb' : '#111827' }}>
              <option value="all">All Categories</option>
              <option value="work">Work</option>
              <option value="personal">Personal</option>
              <option value="learning">Learning</option>
              <option value="health">Health</option>
            </select>

            <select value={filters.priority} onChange={(e) => handleFilterChange('priority', e.target.value as FilterState['priority'])}
              style={{ ...styles.select, backgroundColor: isDarkMode ? '#374151' : '#f3f4f6', color: isDarkMode ? '#f9fafb' : '#111827' }}>
              <option value="all">All Priorities</option>
              <option value="high">🔴 High</option>
              <option value="medium">🟡 Medium</option>
              <option value="low">🟢 Low</option>
            </select>
          </div>

          <div style={styles.controlButtons}>
            <button onClick={() => setShowForm(!showForm)} style={{ ...styles.primaryButton, backgroundColor: '#3b82f6' }}>
              {showForm ? 'Cancel' : '+ Add Todo'}
            </button>
            {selectedIds.size > 0 && (
              <button onClick={() => { batchDelete([...selectedIds]); setSelectedIds(new Set()); }}
                style={{ ...styles.primaryButton, backgroundColor: '#ef4444' }}>
                Delete Selected ({selectedIds.size})
              </button>
            )}
            {stats.completed > 0 && (
              <button onClick={clearCompleted} style={{ ...styles.primaryButton, backgroundColor: '#6b7280' }}>
                Clear Completed
              </button>
            )}
          </div>
        </div>

        {/* ===== ADD FORM ===== */}
        {showForm && (
          <form onSubmit={handleSubmit} style={{ ...styles.form, backgroundColor: isDarkMode ? '#1f2937' : '#ffffff' }}>
            <h3 style={{ ...styles.formTitle, color: isDarkMode ? '#f9fafb' : '#111827' }}>Create New Todo</h3>
            
            <div style={styles.formGroup}>
              <label style={styles.label}>Title *</label>
              <input type="text" value={formData.title} onChange={(e) => setFormData(p => ({ ...p, title: e.target.value }))} required
                style={{ ...styles.input, backgroundColor: isDarkMode ? '#374151' : '#f9fafb', color: isDarkMode ? '#f9fafb' : '#111827' }}
                placeholder="What needs to be done?" />
            </div>

            <div style={styles.formGroup}>
              <label style={styles.label}>Description</label>
              <textarea value={formData.description} onChange={(e) => setFormData(p => ({ ...p, description: e.target.value }))} rows={2}
                style={{ ...styles.textarea, backgroundColor: isDarkMode ? '#374151' : '#f9fafb', color: isDarkMode ? '#f9fafb' : '#111827' }}
                placeholder="Add details..." />
            </div>

            <div style={styles.formRow}>
              <div style={styles.formGroup}>
                <label style={styles.label}>Priority</label>
                <select value={formData.priority} onChange={(e) => setFormData(p => ({ ...p, priority: e.target.value as Priority }))}
                  style={{ ...styles.select, backgroundColor: isDarkMode ? '#374151' : '#f9fafb', color: isDarkMode ? '#f9fafb' : '#111827' }}>
                  <option value="low">🟢 Low</option>
                  <option value="medium">🟡 Medium</option>
                  <option value="high">🔴 High</option>
                </select>
              </div>

              <div style={styles.formGroup}>
                <label style={styles.label}>Category</label>
                <select value={formData.category} onChange={(e) => setFormData(p => ({ ...p, category: e.target.value as Category }))}
                  style={{ ...styles.select, backgroundColor: isDarkMode ? '#374151' : '#f9fafb', color: isDarkMode ? '#f9fafb' : '#111827' }}>
                  <option value="work">Work</option>
                  <option value="personal">Personal</option>
                  <option value="learning">Learning</option>
                  <option value="health">Health</option>
                </select>
              </div>

              <div style={styles.formGroup}>
                <label style={styles.label}>Tags (comma-separated)</label>
                <input type="text" value={formData.tags} onChange={(e) => setFormData(p => ({ ...p, tags: e.target.value }))}
                  style={{ ...styles.input, backgroundColor: isDarkMode ? '#374151' : '#f9fafb', color: isDarkMode ? '#f9fafb' : '#111827' }}
                  placeholder="urgent, bug, feature" />
              </div>
            </div>

            <button type="submit" style={{ ...styles.submitButton, backgroundColor: '#10b981' }}>Create Todo</button>
          </form>
        )}

        {/* ===== INTERNALS PANEL ===== */}
        {showInternals && (
          <div style={{ ...styles.internalsPanel, backgroundColor: isDarkMode ? '#1f2937' : '#fef3c7', borderColor: isDarkMode ? '#f59e0b' : '#f59e0b' }}>
            <h3 style={styles.internalsTitle}>🔬 React Internals Inspector</h3>
            
            <div style={styles.internalsGrid}>
              {/* Fiber Tree Visualization */}
              <div style={styles.internalsCard}>
                <h4 style={styles.internalsCardTitle}>Fiber Node Structure</h4>
                <pre style={{ ...styles.codeBlock, backgroundColor: isDarkMode ? '#111827' : '#1f2937', color: '#a5f3fc' }}>
{`// This component's Fiber node:
{
  tag: FunctionComponent,  // 0
  type: ReactInternalsTodoApp,
  stateNode: null,         // No DOM for function components
  memoizedState: Hook[0],  // ← Linked list of hooks!
  memoizedProps: {},
  updateQueue: null,
  
  // Child fibers created by reconcileChildren:
  child: HeaderFiber,
  sibling: null,
  return: ParentFiber,

  // Effect flags:
  flags: ${todos.length > 0 ? 'Update' : 'NoFlags'},
}`}
                </pre>
              </div>

              {/* Hooks Linked List */}
              <div style={styles.internalsCard}>
                <h4 style={styles.internalsCardTitle}>Hooks Linked List (memoizedState)</h4>
                <pre style={{ ...styles.codeBlock, backgroundColor: isDarkMode ? '#111827' : '#1f2937', color: '#a5f3fc' }}>
{`Hook[0]: useContext(ThemeContext)
  memoizedState: { isDarkMode: ${isDarkMode} }
  next: → Hook[1]

Hook[1]: useReducer(todosReducer)
  memoizedState: [${todos.length} todos]
  queue: { pending: ${'null or updates'} }
  next: → Hook[2]

Hook[2]: useState(filters)
  memoizedState: { search: "${filters.search}", ... }
  next: → Hook[3]

... (total 8 hooks in chain)`}
                </pre>
              </div>

              {/* Render Cycle */}
              <div style={styles.internalsCard}>
                <h4 style={styles.internalsCardTitle}>Current Render Cycle</h4>
                <pre style={{ ...styles.codeBlock, backgroundColor: isDarkMode ? '#111827' : '#1f2937', color: '#a5f3fc' }}>
{`Phase: ${isPending ? 'RENDERING (Transition)' : 'IDLE'}

Last trigger: ${filters.search !== deferredSearch ? 'Search (transition)' : 'User interaction'}

Reconciliation:
  - Elements to process: ${filteredTodos.length + 5}
  - Fibers to create/update: ~${Math.min(filteredTodos.length, 10)}
  - Effects to commit: ${todos.length > 0 ? 'DOM updates + effects' : 'minimal'}

Scheduler:
  - Current priority: ${isPending ? 'TransitionLane' : 'SyncLane'}
  - Callbacks pending: ${isPending ? 'yes' : 'no'}`}
                </pre>
              </div>

              {/* Update Queue */}
              <div style={styles.internalsCard}>
                <h4 style={styles.internalsCardTitle}>Update Queue State</h4>
                <pre style={{ ...styles.codeBlock, backgroundColor: isDarkMode ? '#111827' : '#1f2937', color: '#a5f3fc' }}>
{`useReducer Queue:
  lastRenderedState: ${todos.length} items
  lastRenderedReducer: todosReducer
  numberOfUpdate: 0 (consumed)
  baseState: current
  baseQueue: null (all processed)

Effect Queue (updateQueue):
  lastEffect: 
    → Effect[document.title]
    → Effect[keyboard listener]
    → null (circular)`}
                </pre>
              </div>
            </div>

            <div style={styles.internalsLegend}>
              <strong>Legend:</strong>
              <code style={styles.legendCode}>Hook[N]</code> = Positional hook on fiber
              <code style={styles.legendCode}>→</code> = Next pointer in linked list
              <code style={styles.legendCode}>queue</code> = Circular update list
            </div>
          </div>
        )}

        {/* ===== TODO LIST ===== */}
        <main style={styles.mainContent}>
          {filteredTodos.length === 0 ? (
            <div style={{ ...styles.emptyState, backgroundColor: isDarkMode ? '#1f2937' : '#ffffff' }}>
              <div style={styles.emptyIcon}>📋</div>
              <h3 style={{ ...styles.emptyTitle, color: isDarkMode ? '#f9fafb' : '#111827' }}>
                {todos.length === 0 ? 'No todos yet!' : 'No matching todos'}
              </h3>
              <p style={{ ...styles.emptyText, color: isDarkMode ? '#9ca3af' : '#6b7280' }}>
                {todos.length === 0 ? 'Click "+ Add Todo" to create your first task.' : 'Try adjusting your filters.'}
              </p>
            </div>
          ) : (
            <>
              {/* Selection controls */}
              {selectedIds.size > 0 && (
                <div style={{ ...styles.selectionBar, backgroundColor: isDarkMode ? '#fef3c7' : '#fef3c7' }}>
                  <span>{selectedIds.size} selected</span>
                  <button onClick={() => setSelectedIds(new Set())}>Clear selection</button>
                </div>
              )}

              {/* Todo items */}
              <div style={styles.todoList}>
                {filteredTodos.map(todo => (
                  <div key={todo.id} style={{ position: 'relative' }}>
                    <input
                      type="checkbox"
                      checked={selectedIds.has(todo.id)}
                      onChange={() => toggleSelection(todo.id)}
                      style={styles.checkbox}
                    />
                    <TodoItem
                      todo={todo}
                      onUpdateStatus={updateStatus}
                      onDelete={deleteTodo}
                      isDarkMode={isDarkMode}
                    />
                  </div>
                ))}
              </div>
            </>
          )}
        </main>

        {/* ===== FOOTER WITH CATEGORY STATS ===== */}
        <footer style={{ ...styles.footer, backgroundColor: isDarkMode ? '#1f2937' : '#ffffff' }}>
          <h4 style={{ ...styles.footerTitle, color: isDarkMode ? '#f9fafb' : '#111827' }}>By Category</h4>
          <div style={styles.categoryStats}>
            {(Object.keys(stats.byCategory) as Category[]).map(cat => (
              <div key={cat} style={styles.categoryStat}>
                <span style={styles.categoryName}>{cat}</span>
                <span style={styles.categoryCount}>{stats.byCategory[cat] || 0}</span>
              </div>
            ))}
          </div>
          <div style={styles.footerNote}>
            Press <kbd style={styles.kbd}>Ctrl+/</kbd> to toggle internals view
          </div>
        </footer>
      </div>
    </ThemeProvider>
  );
}

// ============================================================================
// STYLES
// ============================================================================

const styles: Record<string, React.CSSProperties> = {
  appContainer: {
    maxWidth: 900,
    margin: '0 auto',
    minHeight: '100vh',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  },
  header: {
    padding: '20px 24px',
    borderRadius: '12px',
    marginTop: 20,
    boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
  },
  headerTop: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  headerTitle: {
    margin: 0,
    fontSize: 24,
    fontWeight: 700,
    display: 'flex',
    alignItems: 'center',
    gap: 10,
  },
  logo: { fontSize: 28 },
  headerActions: { display: 'flex', gap: 8 },
  iconButton: {
    width: 40,
    height: 40,
    border: 'none',
    borderRadius: 8,
    cursor: 'pointer',
    fontSize: 18,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'background-color 0.2s',
  },
  statsBar: {
    display: 'flex',
    gap: 24,
    padding: '12px 16px',
    borderRadius: 8,
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  stat: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 },
  statNumber: { fontSize: 20, fontWeight: 700 },
  statLabel: { fontSize: 12, color: '#6b7280' },
  progressBarContainer: {
    marginLeft: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    maxWidth: 200,
  },
  progressLabel: { fontSize: 12, color: '#6b7280', whiteSpace: 'nowrap' },
  progressBar: {
    flex: 1,
    height: 8,
    backgroundColor: '#e5e7eb',
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressBarFill: { height: '100%', borderRadius: 4, transition: 'width 0.3s ease' },
  progressPercent: { fontSize: 14, fontWeight: 600, minWidth: 36, textAlign: 'right' },
  controls: {
    padding: '16px 24px',
    marginTop: 16,
    borderRadius: '12px',
    display: 'flex',
    gap: 16,
    flexWrap: 'wrap',
    alignItems: 'center',
    boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
  },
  searchBox: {
    display: 'flex',
    alignItems: 'center',
    flex: 1,
    minWidth: 200,
    position: 'relative',
  },
  searchIcon: { marginRight: 8, fontSize: 16 },
  searchInput: {
    flex: 1,
    padding: '10px 14px',
    border: '1px solid #d1d5db',
    borderRadius: 8,
    fontSize: 14,
    outline: 'none',
    borderWidth: 2,
  },
  pendingIndicator: { marginLeft: 8, fontSize: 12, color: '#6b7280' },
  filters: { display: 'flex', gap: 8, flexWrap: 'wrap' },
  select: {
    padding: '10px 12px',
    border: '1px solid #d1d5db',
    borderRadius: 8,
    fontSize: 14,
    cursor: 'pointer',
    outline: 'none',
  },
  controlButtons: { display: 'flex', gap: 8, marginLeft: 'auto' },
  primaryButton: {
    padding: '10px 18px',
    border: 'none',
    borderRadius: 8,
    color: 'white',
    fontWeight: 600,
    cursor: 'pointer',
    fontSize: 14,
    transition: 'opacity 0.2s',
  },
  form: {
    padding: '24px',
    marginTop: 16,
    borderRadius: '12px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
  },
  formTitle: { margin: '0 0 20px', fontSize: 18, fontWeight: 600 },
  formGroup: { flex: 1, marginBottom: 16, minWidth: 150 },
  formRow: { display: 'flex', gap: 16, flexWrap: 'wrap' },
  label: { display: 'block', marginBottom: 6, fontSize: 13, fontWeight: 500, color: '#374151' },
  input: {
    width: '100%',
    padding: '10px 14px',
    border: '1px solid #d1d5db',
    borderRadius: 8,
    fontSize: 14,
    outline: 'none',
    boxSizing: 'border-box',
  },
  textarea: {
    width: '100%',
    padding: '10px 14px',
    border: '1px solid #d1d5db',
    borderRadius: 8,
    fontSize: 14,
    outline: 'none',
    resize: 'vertical',
    boxSizing: 'border-box',
    fontFamily: 'inherit',
  },
  submitButton: {
    width: '100%',
    padding: '12px',
    border: 'none',
    borderRadius: 8,
    color: 'white',
    fontWeight: 600,
    fontSize: 15,
    cursor: 'pointer',
    marginTop: 8,
  },
  internalsPanel: {
    marginTop: 16,
    padding: 20,
    borderRadius: '12px',
    border: '2px solid',
  },
  internalsTitle: { margin: '0 0 16px', fontSize: 18, color: '#92400e' },
  internalsGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 },
  internalsCard: {
    backgroundColor: 'rgba(0,0,0,0.05)',
    borderRadius: 8,
    padding: 16,
  },
  internalsCardTitle: { margin: '0 0 12px', fontSize: 14, fontWeight: 600, color: '#92400e' },
  codeBlock: {
    margin: 0,
    padding: 12,
    borderRadius: 6,
    fontSize: 12,
    lineHeight: 1.5,
    overflow: 'auto',
    fontFamily: '"Fira Code", "Cascadia Code", monospace',
  },
  internalsLegend: {
    marginTop: 16,
    paddingTop: 12,
    borderTop: '1px solid rgba(0,0,0,0.1)',
    fontSize: 13,
    color: '#92400e',
  },
  legendCode: {
    backgroundColor: 'rgba(0,0,0,0.1)',
    padding: '2px 6px',
    borderRadius: 4,
    fontFamily: 'monospace',
    margin: '0 4px',
  },
  mainContent: { padding: '16px 0' },
  emptyState: {
    textAlign: 'center',
    padding: '60px 20px',
    borderRadius: '12px',
    marginTop: 16,
  },
  emptyIcon: { fontSize: 48, marginBottom: 16 },
  emptyTitle: { margin: '0 0 8px', fontSize: 20 },
  emptyText: { margin: 0, color: '#6b7280' },
  selectionBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '10px 16px',
    borderRadius: 8,
    marginBottom: 12,
    fontWeight: 500,
  },
  todoList: { display: 'flex', flexDirection: 'column', gap: 8 },
  checkbox: {
    position: 'absolute',
    left: -30,
    top: '50%',
    transform: 'translateY(-50%)',
    width: 18,
    height: 18,
    cursor: 'pointer',
  },
  todoItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    padding: '16px',
    borderRadius: 10,
    borderLeft: '4px solid',
    boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
    transition: 'transform 0.2s, box-shadow 0.2s',
    marginLeft: 30,
  },
  statusButton: {
    width: 32,
    height: 32,
    borderRadius: '50%',
    border: 'none',
    color: 'white',
    cursor: 'pointer',
    fontSize: 16,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    transition: 'transform 0.2s',
  },
  todoContent: { flex: 1, minWidth: 0 },
  todoTitle: { margin: '0 0 4px', fontSize: 16, fontWeight: 600, cursor: 'pointer' },
  todoDescription: { margin: '0 0 8px', fontSize: 13, lineHeight: 1.4 },
  todoMeta: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' },
  tag: {
    padding: '2px 8px',
    backgroundColor: '#e5e7eb',
    borderRadius: 12,
    fontSize: 11,
    fontWeight: 500,
  },
  date: { fontSize: 12, color: '#9ca3af', marginLeft: 'auto' },
  editInput: {
    width: '100%',
    padding: '8px 12px',
    border: '2px solid #3b82f6',
    borderRadius: 6,
    fontSize: 16,
    outline: 'none',
  },
  todoActions: { display: 'flex', gap: 4 },
  actionButton: {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    fontSize: 16,
    padding: 6,
    borderRadius: 6,
    transition: 'background-color 0.2s',
  },
  footer: {
    marginTop: 24,
    padding: '20px 24px',
    borderRadius: '12px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
  },
  footerTitle: { margin: '0 0 12px', fontSize: 16 },
  categoryStats: { display: 'flex', gap: 24, flexWrap: 'wrap' },
  categoryStat: { display: 'flex', alignItems: 'center', gap: 8 },
  categoryName: {
    padding: '4px 10px',
    backgroundColor: '#e5e7eb',
    borderRadius: 12,
    fontSize: 12,
    fontWeight: 500,
    textTransform: 'capitalize',
  },
  categoryCount: { fontSize: 18, fontWeight: 700 },
  footerNote: {
    marginTop: 16,
    paddingTop: 12,
    borderTop: '1px solid #e5e7eb',
    fontSize: 13,
    color: '#6b7280',
    textAlign: 'center',
  },
  kbd: {
    padding: '2px 6px',
    backgroundColor: '#e5e7eb',
    borderRadius: 4,
    fontFamily: 'monospace',
    fontSize: 12,
  },
};
