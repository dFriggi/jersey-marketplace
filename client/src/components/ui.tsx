import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

// peças visuais reaproveitadas em todas as telas

type ButtonVariant = "primary" | "secondary" | "ghost";

const buttonStyles: Record<ButtonVariant, string> = {
  primary: "bg-brand text-white shadow-sm hover:bg-brand-dark",
  secondary: "border border-line bg-card text-graphite hover:border-brand hover:text-brand",
  ghost: "text-muted hover:text-brand",
};

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      className={`h-12 rounded-xl px-6 text-base font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${buttonStyles[variant]} ${className}`}
      {...props}
    />
  );
}

export function TextField({
  label,
  error,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string }) {
  return (
    <label className="flex flex-col gap-2">
      <span className="text-sm font-medium text-graphite">{label}</span>
      <input
        className={`h-12 rounded-xl border bg-card px-4 text-base outline-none transition-shadow focus:border-brand focus:ring-4 focus:ring-brand-soft ${error ? "border-danger" : "border-line"}`}
        {...props}
      />
      {error && <span className="text-sm text-danger">{error}</span>}
    </label>
  );
}

export function SelectField({
  label,
  error,
  options,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string; error?: string; options: readonly string[] }) {
  return (
    <label className="flex flex-col gap-2">
      <span className="text-sm font-medium text-graphite">{label}</span>
      <select
        className={`h-12 rounded-xl border bg-card px-4 text-base outline-none transition-shadow focus:border-brand focus:ring-4 focus:ring-brand-soft ${error ? "border-danger" : "border-line"}`}
        {...props}
      >
        <option value="">Selecione</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      {error && <span className="text-sm text-danger">{error}</span>}
    </label>
  );
}

export function ErrorBox({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger">{children}</p>;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-line bg-card p-8 shadow-sm ${className}`}>{children}</div>;
}
