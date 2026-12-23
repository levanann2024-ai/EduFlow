function isPrimarySystemAdmin(user) {
  const configuredEmail = process.env.PRIMARY_ADMIN_EMAIL?.trim().toLowerCase();
  return Boolean(
    configuredEmail
     && user?.role === 'admin'
     && user?.adminScope === 'system'
     && user?.email?.trim().toLowerCase() === configuredEmail,
  );
}

module.exports = { isPrimarySystemAdmin };
