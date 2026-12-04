import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ.pop("ANTHROPIC_API_KEY", None)
os.environ.pop("GROQ_API_KEY", None)
os.environ["LLM_PROVIDER"] = "auto"
os.environ["ADMIN_TOKEN"] = "test-admin"
