export default ({
  className,
  goal,
  handlers: { increment, reset },
  state: {
    complete,
    context: { count },
  },
}) => (
  <main className={className}>
    <h1>Counter</h1>
    <p role="status">{complete ? "Goal reached" : `Count to ${goal}`}</p>
    <p className="count" aria-label={`Count ${count} of ${goal}`}>
      {count}
      <span> / {goal}</span>
    </p>
    <div className="controls">
      <button type="button" onClick={increment} disabled={complete}>
        Add one
      </button>
      <button type="button" onClick={reset} disabled={count === 0}>
        Reset
      </button>
    </div>
  </main>
);
