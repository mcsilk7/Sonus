# syntax=docker/dockerfile:1.7

# =============================================================================
# Stage 1: Build Spring Boot 3.4.x Layered JAR with BuildKit Maven cache
# =============================================================================
FROM maven:3.9.9-eclipse-temurin-21-alpine AS builder
WORKDIR /build

COPY pom.xml .
RUN --mount=type=cache,target=/root/.m2 \
    mvn -B -q dependency:go-offline

COPY src ./src
RUN --mount=type=cache,target=/root/.m2 \
    mvn -B clean package -DskipTests

# Spring Boot 3.3+ official layered extraction (`-Djarmode=tools extract --layers`)
# Produces a thin `app.jar` referencing external `lib/*.jar` for fast cold starts
# and minimal Docker layer churn on application code changes.
RUN set -eux; \
    JAR_FILE="$(ls /build/target/*.jar | grep -v '\.original$' | head -n 1)"; \
    mv "${JAR_FILE}" /build/app.jar; \
    java -Djarmode=tools -jar /build/app.jar extract --layers --destination /build/extracted; \
    mkdir -p \
        /build/extracted/dependencies \
        /build/extracted/spring-boot-loader \
        /build/extracted/snapshot-dependencies \
        /build/extracted/application

# =============================================================================
# Stage 2: Minimal non-root runtime image
# =============================================================================
FROM eclipse-temurin:21-jre-alpine AS runtime
WORKDIR /app

RUN apk add --no-cache curl \
    && addgroup -S sonus \
    && adduser -S sonus -G sonus \
    && chown -R sonus:sonus /app

# Copy extracted layers from least-frequently to most-frequently changed
COPY --from=builder --chown=sonus:sonus /build/extracted/dependencies/ ./
COPY --from=builder --chown=sonus:sonus /build/extracted/spring-boot-loader/ ./
COPY --from=builder --chown=sonus:sonus /build/extracted/snapshot-dependencies/ ./
COPY --from=builder --chown=sonus:sonus /build/extracted/application/ ./

ENV JAVA_OPTS="-XX:+UseContainerSupport -XX:MaxRAMPercentage=75.0 -Djava.security.egd=file:/dev/./urandom"

USER sonus
EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 \
    CMD curl -fsS http://127.0.0.1:8080/actuator/health || exit 1

ENTRYPOINT ["sh", "-c", "exec java ${JAVA_OPTS} -jar /app/app.jar"]
