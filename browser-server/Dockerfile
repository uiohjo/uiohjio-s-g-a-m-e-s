FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium pulseaudio pulseaudio-utils ca-certificates fonts-liberation fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji tini && rm -rf /var/lib/apt/lists/*
RUN useradd --create-home --uid 10001 browser && mkdir /data && chown browser /data
WORKDIR /app
COPY src ./src
USER browser
ENV HOST=0.0.0.0 PORT=8790 DATA=/data CHROME=/usr/bin/chromium LANG=C.UTF-8
VOLUME /data
EXPOSE 8790
HEALTHCHECK CMD node -e "fetch('http://127.0.0.1:8790/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["tini", "--"]
CMD ["node", "src/server.mjs"]
