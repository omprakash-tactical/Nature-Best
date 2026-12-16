from django.apps import AppConfig


class ApiConfig(AppConfig):
    name = "api"

    def ready(self):
        from drf_spectacular.extensions import OpenApiAuthenticationExtension

        class JWTScheme(OpenApiAuthenticationExtension):  # adds the "Authorize" button to /api/docs
            target_class = "api.auth.JWTAuthentication"
            name = "BearerAuth"

            def get_security_definition(self, auto_schema):
                return {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}
