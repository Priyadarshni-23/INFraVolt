function resolveDatabaseUrl({ databaseUrl, firebaseConfigDatabaseUrl, databaseEmulatorHost, projectId }) {
  const emulatorDatabaseUrl = databaseEmulatorHost && projectId
    ? `http://${databaseEmulatorHost}/?ns=${projectId}-default-rtdb`
    : undefined

  return databaseUrl || emulatorDatabaseUrl || firebaseConfigDatabaseUrl
}

module.exports = { resolveDatabaseUrl }
