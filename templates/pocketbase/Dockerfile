# syntax=docker/dockerfile:1.7
FROM alpine:3.25.0@sha256:9a02d613f3a6d99870f9a9dd74a8cd2fe7cd1e61ff8d0b44381464e26b8b8d0d
WORKDIR /pb
ADD --checksum=sha256:0e1f609158ed945f809f8a02ae012aa0427129c66ebb63c1aee76f2c0309373f https://github.com/pocketbase/pocketbase/releases/download/v0.40.6/pocketbase_0.40.6_linux_amd64.zip /tmp/pb.zip
RUN unzip /tmp/pb.zip && rm /tmp/pb.zip && chmod 755 pocketbase && \
    mkdir pb_data && chown 1000:1000 pb_data
COPY pb_migrations/ pb_migrations/
COPY pb_hooks/ pb_hooks/
COPY start.sh .
USER 1000:1000
EXPOSE 8090
ENTRYPOINT ["/bin/sh", "/pb/start.sh"]
