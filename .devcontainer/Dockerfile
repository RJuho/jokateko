ARG VARIANT
FROM mcr.microsoft.com/devcontainers/typescript-node:${VARIANT}

ARG PNPM_VERSION
ARG PLAYWRIGHT_VERSION

USER root

# Install pnpm globally (Corepack was removed in Node 25+)
RUN npm install -g --ignore-scripts "pnpm@${PNPM_VERSION:?PNPM_VERSION build arg is required}" \
    && npm cache clean --force

# Additional developer CLI tools not pre-installed in typescript-node
RUN apt-get update && apt-get install -y --no-install-recommends \
    unzip \
    tree \
    ripgrep \
    fd-find \
    jq \
    bat \
    just \
    && rm -rf /var/lib/apt/lists/* \
    && ln -sf "$(command -v fdfind)" /usr/local/bin/fd \
    && ln -sf "$(command -v batcat)" /usr/local/bin/bat \
    && git config --system --add safe.directory '*'

# Install Playwright Chromium (matching web/package.json) and OS libraries into a shared path so both `node` (dev) and `root` (CI) reuse it
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN mkdir -p "${PLAYWRIGHT_BROWSERS_PATH}" \
    && pnpm dlx --yes "playwright@${PLAYWRIGHT_VERSION:?PLAYWRIGHT_VERSION build arg is required}" install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/* /root/.cache/pnpm /root/.local/share/pnpm \
    && chown -R node:node "${PLAYWRIGHT_BROWSERS_PATH}" \
    && chmod -R a+rX "${PLAYWRIGHT_BROWSERS_PATH}"

# Install uv and uvx from Astral.sh (https://astral.sh/uv)
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /usr/local/bin/

USER node

ENV PATH="/home/node/.local/bin:${PATH}"
