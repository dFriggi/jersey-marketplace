import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// o site chama a API por /api; o Vite repassa para o servidor (porta 3333) tirando o prefixo.
// Para o navegador, site e API ficam no mesmo endereço, e o cookie de login funciona sem CORS.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:3333",
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
