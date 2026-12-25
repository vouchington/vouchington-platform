export interface AthenaStartInput {
  QueryString: string
  WorkGroup: string
  QueryExecutionContext: { Catalog: string; Database: string }
  ExecutionParameters?: string[]
}

export interface AthenaExecutionOutput {
  QueryExecution?:
    | {
        Status?: { State?: string | undefined; StateChangeReason?: string | undefined } | undefined
      }
    | undefined
}

export interface AthenaColumnInfo {
  Name?: string | undefined
  Label?: string | undefined
  Type?: string | undefined
}

export interface AthenaRow {
  Data?: { VarCharValue?: string | undefined }[] | undefined
}

export interface AthenaResultsOutput {
  NextToken?: string | undefined
  ResultSet?:
    | {
        Rows?: AthenaRow[] | undefined
        ResultSetMetadata?: { ColumnInfo?: AthenaColumnInfo[] | undefined } | undefined
      }
    | undefined
}

/** Each function sends one `@aws-sdk/client-athena` command with the given input. */
export interface AthenaQueryClient {
  startQueryExecution: (
    input: AthenaStartInput,
  ) => Promise<{ QueryExecutionId?: string | undefined }>
  getQueryExecution: (input: { QueryExecutionId: string }) => Promise<AthenaExecutionOutput>
  getQueryResults: (input: {
    QueryExecutionId: string
    MaxResults: number
    NextToken?: string
  }) => Promise<AthenaResultsOutput>
  stopQueryExecution: (input: { QueryExecutionId: string }) => Promise<unknown>
}
