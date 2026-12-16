# dullage/flatnotes v5.5.5, linux/amd64
FROM dullage/flatnotes:v5.5.5@sha256:c3c883b677ecf840bb5abca2cdd8955357fdd1cb1b2d82f91d9502d0db5b2c1a
WORKDIR /app
RUN mkdir -p /trial/notes && chown 1000:1000 /trial/notes
COPY --chown=1000:1000 notes/ /trial/notes/
COPY start.py /app/start.py
ENV FLATNOTES_PATH=/trial/notes FLATNOTES_PORT=8080
USER 1000:1000
RUN test -w /trial/notes && test -w "/trial/notes/Release checklist.md"
EXPOSE 8080
ENTRYPOINT ["python", "/app/start.py"]
