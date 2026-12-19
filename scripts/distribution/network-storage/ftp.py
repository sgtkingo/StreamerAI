"""Disposable read-only FTP and explicit FTPS fixture."""
import os

from pyftpdlib.authorizers import DummyAuthorizer
from pyftpdlib.handlers import TLS_FTPHandler
from pyftpdlib.servers import FTPServer

users = DummyAuthorizer()
users.add_user("viewer", os.environ["TEST_PASSWORD"], "/media", perm="elr")
TLS_FTPHandler.authorizer = users
TLS_FTPHandler.certfile = "/public/ftp.crt"
TLS_FTPHandler.keyfile = "/tmp/ftp.key"
FTPServer(("0.0.0.0", 21), TLS_FTPHandler).serve_forever()
