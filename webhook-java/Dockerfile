# Build the jar with Maven on JDK 21, run it on a JRE as a user without
# privileges. Secrets are not in the image: set them in the container's
# environment (see .env.example).
FROM maven:3.9.16-eclipse-temurin-21-noble AS build
WORKDIR /src
COPY pom.xml ./
RUN mvn -B -ntp -q dependency:go-offline
COPY src src
RUN mvn -B -ntp -q package -DskipTests

FROM eclipse-temurin:21.0.13_9-jre-noble
WORKDIR /app
COPY --from=build /src/target/app.jar app.jar
# The SQLite file lives in /data: mount a disk there to keep it across deploys.
RUN mkdir /data && chown 10001:10001 /data
ENV EVENTS_DB=/data/events.db
ENV PORT=8080
EXPOSE 8080
USER 10001:10001
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
