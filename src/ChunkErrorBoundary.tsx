import { Component, type ReactNode } from "react";

type Props = { children: ReactNode; silent?: boolean };
type State = { hasError: boolean };

export class ChunkErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    if (this.props.silent) return null;
    return (
      <div className="empty-state" role="alert">
        <p>页面模块加载失败，可能是站点刚刚更新。</p>
        <button
          type="button"
          className="primary"
          onClick={() => window.location.reload()}
        >
          刷新页面
        </button>
      </div>
    );
  }
}
