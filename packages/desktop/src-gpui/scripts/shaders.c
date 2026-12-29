// GPUI 0.3.0's D3D11 entry points and profiles. D3DCompileFromFile and fxc
// both use the Windows HLSL compiler. Run in an isolated output directory.
#define COBJMACROS
#include <windows.h>
#include <d3dcompiler.h>
#include <stdio.h>

static const char *modules[] = {
    "quad", "opaque_quad", "shadow", "path_tile", "underline",
    "monochrome_sprite", "subpixel_sprite", "polychrome_sprite"
};

static int compile(const wchar_t *path, const char *module, int vertex, UINT flags) {
    char entry[64];
    wchar_t file[64];
    snprintf(entry, sizeof(entry), "%s_%s", module, vertex ? "vertex" : "fragment");
    swprintf(file, ARRAYSIZE(file), L"%hs_%hs.cso", module, vertex ? "vs" : "ps");
    ID3DBlob *code = NULL, *messages = NULL;
    HRESULT hr = D3DCompileFromFile(path, NULL, NULL, entry, vertex ? "vs_4_1" : "ps_4_1",
                                  flags, 0, &code, &messages);
    if (messages) {
        fprintf(stderr, "%s\n", (const char *)ID3D10Blob_GetBufferPointer(messages));
        ID3D10Blob_Release(messages);
    }
    if (SUCCEEDED(hr)) hr = D3DWriteBlobToFile(code, file, TRUE);
    if (code) ID3D10Blob_Release(code);
    if (FAILED(hr)) fprintf(stderr, "%s: HRESULT 0x%08lx\n", entry, (unsigned long)hr);
    return FAILED(hr);
}

int wmain(int argc, wchar_t **argv) {
    if (argc != 3) return 2;
    UINT flags = !wcscmp(argv[2], L"release") ? D3DCOMPILE_OPTIMIZATION_LEVEL3
                                             : D3DCOMPILE_DEBUG | D3DCOMPILE_SKIP_OPTIMIZATION;
    for (size_t i = 0; i < ARRAYSIZE(modules); i++) {
        if (compile(argv[1], modules[i], 1, flags) || compile(argv[1], modules[i], 0, flags))
            return 1;
    }
    return 0;
}
