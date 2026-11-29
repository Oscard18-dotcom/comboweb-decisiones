# EN COMBO · Toma de decisiones — imagen con Node 22 + Java 17 + Weka (para el análisis integrado).
# Etapa 1: descarga Weka (Maven) y compila el programa Java.
FROM maven:3.9-eclipse-temurin-17 AS weka
WORKDIR /w
COPY java/pom.xml .
RUN mvn -q -B dependency:copy-dependencies -DoutputDirectory=/w/lib -DincludeScope=runtime
COPY java/src ./src
RUN mkdir /w/clases && javac -cp "/w/lib/*" -d /w/clases src/AnalisisWeka.java

# Etapa 2: servidor Node con un JRE (sin compilador ni Maven, para que la imagen sea ligera).
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-17-jre-headless \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
COPY --from=weka /w/lib ./java/lib
COPY --from=weka /w/clases ./java/clases
ENV NODE_ENV=production WEKA_XMX=192m
USER node
EXPOSE 10000
CMD ["npm", "run", "start:nube"]
