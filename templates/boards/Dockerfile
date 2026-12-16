FROM vikunja/vikunja:2.8.0@sha256:35d937baf3b5d5803bed6b9e11d007448b7b536df9e4346dc35551e1072636c3 AS tasks
FROM grafana/grafana:13.4.0-slim@sha256:d9396b0512fbc30b7512e230982ca9be6462c4db0da3fa541da7f8b346ac82e2 AS metrics
FROM node:24.24.0-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS base
WORKDIR /trial
RUN mkdir data && chown node:node data
USER node
EXPOSE 8080

FROM base AS vikunja
COPY --from=tasks /app/vikunja/vikunja /trial/vikunja
COPY *.ts ./
ENTRYPOINT ["node","start.ts","vikunja"]

FROM base AS grafana
COPY --from=metrics /usr/share/grafana /trial/grafana
COPY *.ts ./
ENTRYPOINT ["node","start.ts","grafana"]
