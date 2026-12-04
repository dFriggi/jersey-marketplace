// toda chamada à API passa por aqui: prefixo /api (o Vite repassa ao servidor), JSON e erros padronizados

// erro devolvido pelo servidor: { error: { code, message } }
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH";
  body?: unknown;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: options.method ?? "GET",
    headers: options.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    // o cookie de login vai junto sozinho; o site nunca lê o token
    credentials: "same-origin",
  });

  if (response.status === 204) return undefined as T;

  const data: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const error = (data as { error?: { code?: string; message?: string } } | null)?.error;

    // sem o formato { error } a resposta não veio do servidor (por exemplo, o servidor está desligado)
    if (!error?.message) {
      throw new ApiError(
        response.status,
        "server_unreachable",
        "Não foi possível falar com o servidor. Tente de novo."
      );
    }

    throw new ApiError(response.status, error.code ?? "unknown_error", error.message);
  }

  return data as T;
}

// mensagem para mostrar ao usuário, venha o erro do servidor ou da rede
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return "Não foi possível falar com o servidor. Tente de novo.";
}
