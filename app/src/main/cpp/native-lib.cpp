#include <jni.h>
#include <android/log.h>
#include <cstdlib>
#include <string>
#include <vector>
#include <unistd.h>
#include "node.h"
namespace node { int Start(int argc, char* argv[]); }
static const char* TAG="TSStudioNode";
static std::string toUtf8(JNIEnv* env,jstring value){
 if(value==nullptr)return {};
 const char* chars=env->GetStringUTFChars(value,nullptr);if(chars==nullptr)return {};
 std::string result(chars);env->ReleaseStringUTFChars(value,chars);return result;
}
extern "C" JNIEXPORT jint JNICALL
Java_com_tsstudio_ide_NodeNative_startNodeWithArguments(
 JNIEnv* env,jclass,jobjectArray arguments,jstring workspacePath,jstring cachePath,jstring homePath,jstring compileCachePath){
 const std::string workspace=toUtf8(env,workspacePath),cache=toUtf8(env,cachePath),home=toUtf8(env,homePath),compileCache=toUtf8(env,compileCachePath);
 if(workspace.empty()||cache.empty()||home.empty())return 2;
 setenv("HOME",home.c_str(),1);setenv("TMPDIR",cache.c_str(),1);setenv("NODE_COMPILE_CACHE",compileCache.c_str(),1);
 setenv("NODE_COMPILE_CACHE_PORTABLE","1",1);setenv("UV_THREADPOOL_SIZE","2",1);setenv("NODE_OPTIONS","--max-old-space-size=256",1);
 setenv("TS_STUDIO_ANDROID","1",1);
 if(chdir(workspace.c_str())!=0){__android_log_write(ANDROID_LOG_ERROR,TAG,"Unable to change to project directory.");return 3;}
 if(arguments==nullptr)return 4;
 const jsize argc=env->GetArrayLength(arguments);if(argc<=0||argc>128)return 5;
 std::vector<std::string> storage;storage.reserve(static_cast<size_t>(argc));
 for(jsize i=0;i<argc;i++){auto item=static_cast<jstring>(env->GetObjectArrayElement(arguments,i));storage.push_back(toUtf8(env,item));if(item)env->DeleteLocalRef(item);}
 std::vector<char*> argv;argv.reserve(static_cast<size_t>(argc));for(auto& value:storage)argv.push_back(value.data());
 __android_log_print(ANDROID_LOG_INFO,TAG,"Starting embedded Node.js with %d arguments.",argc);
 return static_cast<jint>(node::Start(static_cast<int>(argc),argv.data()));
}
