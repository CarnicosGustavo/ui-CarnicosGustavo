#syntax=docker/dockerfile:1
# UI de Carnicos Gustavo (Vite + endpoints serverless en api/).
# Las funciones de api/ usan la API de Vercel (req.query/res.status), que es
# un subconjunto de Node/Express: server.mjs las monta tal cual.
FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# prebuild compila los cg-*.jsx a public/cg/*.js; despues vite genera dist/
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
# solo se necesita supabase-js en runtime
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/api ./api
COPY --from=builder /app/server.mjs ./server.mjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server.mjs"]
