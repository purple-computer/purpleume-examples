# Build the fat jar with Gradle 9.4.1 (the wrapper's version) on JDK 21, then
# run it on distroless Java 21 as a user other than root. Secrets come from
# the environment at run time, never from the image.
FROM gradle:9.4.1-jdk21-noble AS build
WORKDIR /src
COPY settings.gradle.kts build.gradle.kts ./
COPY src/main/ src/main/
RUN gradle buildFatJar --no-daemon --console=plain

FROM gcr.io/distroless/java21-debian12:nonroot
COPY --from=build /src/build/libs/token-kotlin-ktor.jar /app/token-kotlin-ktor.jar
USER nonroot:nonroot
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/token-kotlin-ktor.jar"]
