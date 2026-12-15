import { css } from "framework";

export default () => css`
  & {
    box-sizing: border-box;
    min-height: 100dvh;
    padding: clamp(2rem, 10vw, 8rem);
    background: #f5f2e9;
    color: #24271e;
    font: 1.125rem/1.5 system-ui, sans-serif;
  }

  & h1, & p { margin: 0; }

  & .count {
    margin: 1.5rem 0;
    font: 600 clamp(5rem, 16vw, 10rem)/1 Georgia, serif;
    font-variant-numeric: tabular-nums;
  }

  & .count span { font-size: 0.35em; }

  & .controls {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  & button {
    border: 1px solid currentColor;
    border-radius: 0.25rem;
    padding: 0.55rem 1rem;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  & button:first-child {
    background: #24271e;
    color: #f5f2e9;
  }

  & button:disabled {
    opacity: 0.5;
    cursor: default;
  }

  & button:focus-visible {
    outline: 2px solid #24271e;
    outline-offset: 3px;
  }
`;
