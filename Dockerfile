# The H-KIDS cockpit as one image: the Node server, its frontend and the Prisma
# migrations. Customer data never enters the image: generated documents, the
# catalogue and the conversations live in volumes (see deploy/).
FROM node:24-bookworm-slim

# Liberation Sans is metric-compatible with Arial, the face the H-KIDS
# documents were designed in; the PDF renderer finds it by its usual path.
# DejaVu Sans holds the Arabic letters, for a company whose documents are in Arabic.
RUN apt-get update \
  && apt-get install -y --no-install-recommends fonts-liberation fonts-dejavu-core openssl ca-certificates python3 python3-venv \
  && rm -rf /var/lib/apt/lists/*

# The dessinateur méthodes' engine (dessinateur/, Python), which the Production
# agent runs to draw the DXF of the CNC, in its own environment.
COPY dessinateur/requirements.txt /opt/dessinateur-requirements.txt
RUN python3 -m venv /opt/dessinateur \
  && /opt/dessinateur/bin/pip install --no-cache-dir -r /opt/dessinateur-requirements.txt

WORKDIR /app

COPY package.json package-lock.json ./
# Development dependencies included: the Prisma CLI applies the migrations at
# start-up.
RUN npm ci --no-audit --no-fund

COPY . .
# prisma.config.js reads DATABASE_URL, which only exists at run time; generating
# the client never connects, so a placeholder is enough here.
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" npx prisma generate \
  && mkdir -p data assets/documents/generated archive \
  && chown -R node:node /app

USER node
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DESSINATEUR_PYTHON=/opt/dessinateur/bin/python \
    PYTHONDONTWRITEBYTECODE=1
EXPOSE 3000

# Migrations are additive and idempotent: applying them at every start keeps the
# database in step with the code that is about to run.
# exec: node replaces the shell, so it receives the stop signal itself and
# finishes the answers on their way before it exits (a shell would not pass the
# signal on, and Docker would cut them after its grace period).
CMD ["sh", "-c", "npx prisma migrate deploy && exec node src/server.js"]
