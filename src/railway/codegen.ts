import type { CodegenConfig } from "@graphql-codegen/cli";

export default {
  schema:
    process.env.RAILWAY_SCHEMA_FILE ||
    "https://backboard.railway.com/graphql/v2",
  documents: "src/railway/operations.graphql",
  generates: {
    "src/railway/operations.generated.ts": {
      plugins: ["typescript-operations", "typed-document-node"],
      config: {
        skipTypename: true,
        useTypeImports: true,
        scalars: { EnvironmentVariables: "Record<string, string>" },
        defaultScalarType: "unknown",
        enumsAsTypes: true,
      },
    },
  },
} satisfies CodegenConfig;
