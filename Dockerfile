# The site and its API in one image, for any host that runs containers. See docs/HOSTING.md.
# Build: docker build --build-arg VITE_CONTACT_EMAIL=you@example.com -t stride-circle .
#        Add --build-arg HOSTED_BY="Google Cloud", the company the container runs at. A site with real runners needs it.
#        Add --build-arg STORE=sample for a site that shows only the sample runner.
# No secrets go in here. Give them to the container when it starts.

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.js ./
COPY public ./public
COPY src ./src
COPY shared ./shared
# Shown on the privacy page, so it is public. It is read while the pages are built.
ARG VITE_CONTACT_EMAIL=
# Named on the privacy page and in the consent text, and below for the server.
ARG HOSTED_BY=
# "sample" for a site that shows only the sample runner: its front page is then written into the HTML (vite.config.js).
ARG STORE=
RUN VITE_CONTACT_EMAIL="$VITE_CONTACT_EMAIL" HOSTED_BY="$HOSTED_BY" STORE="$STORE" npm run build

FROM node:24-alpine AS packages
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-alpine
WORKDIR /app
ARG VITE_CONTACT_EMAIL=
ARG HOSTED_BY=
ENV NODE_ENV=production PORT=8080 VITE_CONTACT_EMAIL=$VITE_CONTACT_EMAIL HOSTED_BY=$HOSTED_BY
# For a container with 1 GB (docs/HOSTING.md): 640 MB for what the site holds, the rest for compressing and for Node itself.
# Without a limit Node sizes itself by the machine underneath, and the host ends the container instead of Node tidying up.
# A host with another size can set NODE_OPTIONS itself.
ENV NODE_OPTIONS=--max-old-space-size=640
COPY package.json ./
COPY shared ./shared
COPY server ./server
# The settings check, and the table list it reads.
COPY scripts ./scripts
COPY sql ./sql
COPY --from=packages /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# The files belong to root, so the running site cannot change its own code.
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
STOPSIGNAL SIGTERM
CMD ["node", "server/serve.js"]
