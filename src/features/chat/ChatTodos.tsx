import { tr } from '../../lib/i18n';
import { useState } from 'react';
import type { ChatTodo } from './chatState';

const marks: Record<ChatTodo['status'], string> = { pending: '○', running: '◐', done: '●' };
const words = {
  get pending() {
    return tr('chat.chatTodos.pending');
  },
  get running() {
    return tr('chat.chatTodos.running');
  },
  get done() {
    return tr('chat.chatTodos.done');
  },
};

/**
 * The agent's own to-do list over the prompt box (AC.13): one line that says how far it is and
 * what it is doing now, which opens to the whole list.
 */
export function ChatTodos({ todos, working }: { todos: ChatTodo[]; working: boolean }) {
  const [open, setOpen] = useState(false);
  const done = todos.filter((t) => t.status === 'done').length;
  // A list all done has nothing left to say once its turn is over.
  if (!todos.length || (done === todos.length && !working)) return null;
  const now =
    todos.find((t) => t.status === 'running') ?? todos.find((t) => t.status === 'pending');
  return (
    <div className="chat-todos">
      <button
        type="button"
        className="chat-todos-head"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        <b>{tr('chat.chatTodos.progress', { done, total: todos.length })}</b>
        {!open && now && <span className="chat-detail">{now.text}</span>}
      </button>
      {open && (
        <ol aria-label={tr('chat.chatTodos.toDoList')}>
          {todos.map((todo, index) => (
            <li key={index} className={todo.status}>
              <span aria-hidden="true">{marks[todo.status]}</span>
              <span className="sr-only">{words[todo.status]}</span>
              <span>{todo.text}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
