#!/usr/bin/bash
# Runs inside the portable MSYS2 (MSYSTEM=UCRT64). Builds the libdragon library and host
# tools and installs them next to the MIPS compiler. Usage: libdragon.sh <source dir> <N64_INST>
set -euo pipefail
export N64_INST="$(cygpath -m "$2")"
cd "$(cygpath -u "$1")"
# mingw32-make and the MSYS make disagree about paths; libdragon wants the MSYS one.
# The host tools build with -Werror, which newer host GCCs trip over (array-bounds, memmem).
sed -i -e 's/ -Wall -Werror/ -Wall/' -e 's/^\(CXXFLAGS += -Wno-c++11-narrowing.*conversion-null\)$/\1 -fpermissive/' tools/Makefile
make -j"$(nproc)" install-mk
make -j"$(nproc)" libdragon tools
make install tools-install
# Some C++ tools are not fully static; put their runtime next to them so they run outside MSYS2.
cp /ucrt64/bin/{libgcc_s_seh-1,libstdc++-6,libwinpthread-1}.dll "$(cygpath -u "$N64_INST")/bin/"
