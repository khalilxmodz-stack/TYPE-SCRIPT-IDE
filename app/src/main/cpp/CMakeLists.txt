cmake_minimum_required(VERSION 3.22.1)
project(tsstudio_node)

add_library(libnode SHARED IMPORTED)
set_target_properties(libnode PROPERTIES
    IMPORTED_LOCATION "${CMAKE_CURRENT_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}/libnode.so"
)

add_library(tsstudio_node SHARED native-lib.cpp)
target_include_directories(tsstudio_node PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}/node/include/node"
)

find_library(log-lib log)
target_link_libraries(tsstudio_node libnode ${log-lib})
