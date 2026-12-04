# ADR-0001 Share the manifest's content bundle

The extension loads its content modules into a shared scope. Each module must run after the modules whose globals it reads.

The manifest owns the order and the list of platform adapters. The popup uses the same ordered list when registering the bundle for a site the user has enabled. The validator reads the adapter files from the manifest and checks the order of dependency pairs when both files are present. This keeps optional-site registration and the static bundle in step when modules move or adapters are added.
