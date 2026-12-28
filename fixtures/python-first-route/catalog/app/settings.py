import os


def path_of(name):
    return os.environ.get(name.upper() + "_PATH", "/" + name)
