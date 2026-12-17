.PHONY: format lint test live_test clean

format:
	ruff format src tests
	ruff check --fix src tests

lint:
	ruff check src tests
	ruff format --check src tests
	mypy src/haystack_integrations

test:
	pytest tests -v -m "not live"

live_test:
	pytest tests -v -m live

clean:
	rm -rf build dist *.egg-info .pytest_cache .mypy_cache .ruff_cache
	find . -type d -name __pycache__ -exec rm -rf {} +
