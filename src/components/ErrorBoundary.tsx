import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'Ocurrió un error inesperado.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0C0E13] text-[#F1F3F7] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-[#151820] border border-white/[0.1] p-6 space-y-4">
            <h1 className="font-display font-bold text-xl text-white">Algo salió mal</h1>
            <p className="text-sm text-[#9BA1AE]">
              No pudimos completar la acción en VozSala. Recarga la página para volver a intentarlo.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2.5 rounded-xl bg-[#5B7CFA] hover:bg-[#4C6DF0] text-sm font-semibold text-white cursor-pointer"
            >
              Recargar página
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
