import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { api, errorMessage } from "../api/client";
import { BRAZILIAN_STATES, type Address, type User } from "../api/types";
import { ME_KEY } from "../auth/useMe";
import { Button, Card, ErrorBox, SelectField, TextField } from "../components/ui";

interface Form {
  name: string;
  email: string;
  password: string;
  zipCode: string;
  street: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  state: string;
}

type Errors = Partial<Record<keyof Form, string>>;

const EMPTY: Form = {
  name: "",
  email: "",
  password: "",
  zipCode: "",
  street: "",
  number: "",
  complement: "",
  district: "",
  city: "",
  state: "",
};

const onlyDigits = (value: string) => value.replace(/\D/g, "");

// as mesmas regras do servidor, só para avisar antes de enviar; quem decide é o servidor
function validate(form: Form): Errors {
  const errors: Errors = {};
  if (form.name.trim().length < 2) errors.name = "O nome precisa de pelo menos 2 letras";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errors.email = "Informe um e-mail válido";
  if (form.password.length < 8) errors.password = "A senha precisa de pelo menos 8 caracteres";
  if (onlyDigits(form.zipCode).length !== 8) errors.zipCode = "O CEP tem 8 dígitos";
  if (!form.street.trim()) errors.street = "Informe a rua";
  if (!form.number.trim()) errors.number = "Informe o número";
  if (!form.district.trim()) errors.district = "Informe o bairro";
  if (!form.city.trim()) errors.city = "Informe a cidade";
  if (!form.state) errors.state = "Escolha a UF";
  return errors;
}

function addressOf(form: Form): Address {
  return {
    zipCode: onlyDigits(form.zipCode),
    street: form.street.trim(),
    number: form.number.trim(),
    ...(form.complement.trim() ? { complement: form.complement.trim() } : {}),
    district: form.district.trim(),
    city: form.city.trim(),
    state: form.state as Address["state"],
  };
}

export function RegisterPage() {
  const [form, setForm] = useState<Form>(EMPTY);
  const [touched, setTouched] = useState(false);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const errors = touched ? validate(form) : {};
  const field = (key: keyof Form) => ({
    value: form[key],
    error: errors[key],
    onChange: (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }),
  });

  // cadastra e já entra, para a pessoa não digitar a senha de novo
  const register = useMutation({
    mutationFn: async () => {
      const { name, email, password } = form;
      await api<User>("/auth/register", { method: "POST", body: { name, email, password, address: addressOf(form) } });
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
    if (Object.keys(validate(form)).length > 0) return;

    register.mutate();
  }

  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-8">
      <img src="/jersey-logo.png" alt="Jersey" className="h-32 w-auto" />

      <Card className="w-full">
        <h1 className="mb-6 text-2xl font-semibold text-graphite">Criar conta</h1>

        <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
          <TextField label="Nome" autoComplete="name" maxLength={80} {...field("name")} />
          <TextField label="E-mail" type="email" autoComplete="email" {...field("email")} />
          <TextField label="Senha" type="password" autoComplete="new-password" maxLength={72} {...field("password")} />

          <div className="mt-2 border-t border-line pt-6">
            <h2 className="text-lg font-semibold text-graphite">Endereço de entrega</h2>
            <p className="mt-1 text-sm text-muted">Só quem for te enviar uma camisa vê o seu endereço.</p>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
            <TextField
              label="CEP"
              inputMode="numeric"
              autoComplete="postal-code"
              placeholder="00000-000"
              maxLength={9}
              {...field("zipCode")}
            />
            <div className="sm:col-span-2">
              <TextField label="Rua" autoComplete="address-line1" {...field("street")} />
            </div>
            <TextField label="Número" {...field("number")} />
            <div className="sm:col-span-2">
              <TextField label="Complemento (opcional)" autoComplete="address-line2" {...field("complement")} />
            </div>
            <TextField label="Bairro" {...field("district")} />
            <TextField label="Cidade" autoComplete="address-level2" {...field("city")} />
            <SelectField label="UF" options={BRAZILIAN_STATES} {...field("state")} />
          </div>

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
