FROM oven/bun:1.3.14-slim
USER 1000:1000
WORKDIR /tmp
ENTRYPOINT ["/usr/local/bin/bun","--no-env-file","--no-macros","-e"]
