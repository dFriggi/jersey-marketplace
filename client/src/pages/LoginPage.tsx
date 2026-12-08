import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { api, errorMessage } from "../api/client";
import type { User } from "../api/types";
import { ME_KEY } from "../auth/useMe";
import { Button, Card, ErrorBox, TextField } from "../components/ui";

export function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  // se veio de uma página que exige login, volta para ela
  const from = (location.state as { from?: string } | null)?.from ?? "/";

  const login = useMutation({
    mutationFn: () => api<User>("/auth/login", { method: "POST", body: { email, password } }),
    onSuccess: (user) => {
      queryClient.setQueryData(ME_KEY, user);
      navigate(from, { replace: true });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    login.mutate();
  }

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-8">
      <img src="/jersey-logo.png" alt="Jersey" className="h-32 w-auto" />

      <Card className="w-full">
        <h1 className="mb-6 text-2xl font-semibold text-graphite">Entrar</h1>

        <form onSubmit={submit} className="flex flex-col gap-5">
          <TextField
            label="E-mail"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <TextField
            label="Senha"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />

          {login.isError && <ErrorBox>{errorMessage(login.error)}</ErrorBox>}

          <Button type="submit" disabled={login.isPending}>
            {login.isPending ? "Entrando…" : "Entrar"}
          </Button>
        </form>

        <p className="mt-6 text-sm text-muted">
          Não tem conta?{" "}
          <Link to="/cadastro" className="font-medium text-brand">
            Criar conta
          </Link>
        </p>
      </Card>
    </div>
  );
}
