# Zero dependencies, so there is no npm install step.
FROM node:24-alpine

ENV NODE_ENV=production \
    PORT=3000 \
    TRUST_PROXY=1

WORKDIR /app

# Copy only what runs. Never copy .env: keys come from the host's settings.
COPY --chown=node:node package.json ./
COPY --chown=node:node server ./server
COPY --chown=node:node public ./public
COPY --chown=node:node data ./data

# The official image ships a non-root "node" user.
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node","server/index.js"]
