import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { api, errorMessage } from "../api/client";
import type { User } from "../api/types";
import { ME_KEY } from "../auth/useMe";
import { Button, Card, ErrorBox, TextField } from "../components/ui";

// as mesmas regras do servidor, só para avisar antes de enviar; quem decide é o servidor
function validate(name: string, password: string) {
  return {
    name: name.trim().length < 2 ? "O nome precisa de pelo menos 2 letras" : undefined,
    password: password.length < 8 ? "A senha precisa de pelo menos 8 caracteres" : undefined,
  };
}

export function RegisterPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [touched, setTouched] = useState(false);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const errors: { name?: string; password?: string } = touched ? validate(name, password) : {};

  // cadastra e já entra, para a pessoa não digitar a senha de novo
  const register = useMutation({
    mutationFn: async () => {
      await api<User>("/auth/register", { method: "POST", body: { name, email, password } });
      return api<User>("/auth/login", { method: "POST", body: { email, password } });
    },
    onSuccess: (user) => {
      queryClient.setQueryData(ME_KEY, user);
      navigate("/", { replace: true });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);

    const found = validate(name, password);
    if (found.name || found.password) return;

    register.mutate();
  }

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-8">
      <img src="/jersey-logo.png" alt="Jersey" className="h-32 w-auto" />

      <Card className="w-full">
        <h1 className="mb-6 text-2xl font-semibold text-graphite">Criar conta</h1>

        <form onSubmit={submit} className="flex flex-col gap-5">
          <TextField
            label="Nome"
            autoComplete="name"
            required
            maxLength={80}
            value={name}
            error={errors.name}
            onChange={(event) => setName(event.target.value)}
          />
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
            autoComplete="new-password"
            required
            maxLength={72}
            value={password}
            error={errors.password}
            onChange={(event) => setPassword(event.target.value)}
          />

          {register.isError && <ErrorBox>{errorMessage(register.error)}</ErrorBox>}

          <Button type="submit" disabled={register.isPending}>
            {register.isPending ? "Criando…" : "Criar conta"}
          </Button>
        </form>

        <p className="mt-6 text-sm text-muted">
          Já tem conta?{" "}
          <Link to="/entrar" className="font-medium text-brand">
            Entrar
          </Link>
        </p>
      </Card>
    </div>
  );
}
