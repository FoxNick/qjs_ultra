package com.whl.quickjs.wrapper;

import java.io.Closeable;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.io.FileReader;
import java.io.FileInputStream;
import java.lang.reflect.Field;
import java.io.InputStream;
import java.io.BufferedReader;
import java.io.InputStreamReader;

public class QuickJSContext implements Closeable {

    @Override
    public void close() {
        destroy();
    }

    public interface Console {
        void log(String info);
        void info(String info);
        void warn(String info);
        void error(String info);
    }

    public interface LeakDetectionListener {
        void notifyLeakDetected(JSObject leak, String stringValue);
    }

    /*public static abstract class DefaultModuleLoader extends ModuleLoader {

	 @Override
	 public boolean isBytecodeMode() {
	 return false;
	 }

	 @Override
	 public byte[] getModuleBytecode(String moduleName) {
	 return null;
	 }
	 }

	 public static abstract class BytecodeModuleLoader extends ModuleLoader {
	 @Override
	 public boolean isBytecodeMode() {
	 return true;
	 }

	 @Override
	 public String getModuleStringCode(String moduleName) {
	 return null;
	 }
	 }*/

    private static final String UNKNOWN_FILE = "unknown.js";

    public static QuickJSContext create() {
        return new QuickJSContext(new JSObjectCreator() {
				@Override
				public JSObject newObject(QuickJSContext context, long pointer) {
					return new QuickJSObject(context, pointer);
				}

				@Override
				public JSArray newArray(QuickJSContext context, long pointer) {
					return new QuickJSArray(context, pointer);
				}

				@Override
				public JSFunction newFunction(QuickJSContext context, long pointer, long thisPointer, int thisPointerTag) {
					return new QuickJSFunction(context, pointer, thisPointer, thisPointerTag);
				}
			});
    }

    public static QuickJSContext create(JSObjectCreator creator) {
        return new QuickJSContext(creator);
    }

    public boolean isLiveObject(JSObject jsObj) {
        checkSameThread();
        checkDestroyed();
        return isLiveObject(runtime, jsObj.getPointer());
    }

    public void setConsole(final Console console) {
        if (console == null) {
            return;
        }

        JSObject consoleObj = getGlobalObject().getJSObject("console");
        if (consoleObj == null) {
            return;
        }
        try {
        consoleObj.set("stdout", new JSCallFunction() {
				@Override
				public Object call(Object... args) {
					if (args.length >= 2) {
						String level = (String) args[0];
						String info = (String) args[1];

						switch (level) {
							case "info":
								console.info(info);
								break;
							case "warn":
								console.warn(info);
								break;
							case "error":
								console.error(info);
								break;
							case "log":
							case "debug":
							default:
								console.log(info);
								break;
						}
					}
					return null;
				}
			});
        } finally {
            consoleObj.release();
        }
    }

    public void setMaxStackSize(int maxStackSize) {
        checkSameThread();
        checkDestroyed();
        setMaxStackSize(runtime, maxStackSize);
    }

    public void runGC() {
        checkSameThread();
        checkDestroyed();
        runGC(runtime);
    }

    public void setMemoryLimit(int memoryLimitSize) {
        checkSameThread();
        checkDestroyed();
        setMemoryLimit(runtime, memoryLimitSize);
    }

    public void dumpMemoryUsage(File target) {
        checkSameThread();
        checkDestroyed();
        String fileName = null;
        if (target != null && target.exists()) {
            fileName = target.getAbsolutePath();
        }

        dumpMemoryUsage(runtime, fileName);
    }

    // will use stdout to print.
    public void dumpMemoryUsage() {
        dumpMemoryUsage(null);
    }

    // Return the byte size.
    public long getMemoryUsedSize() {
        checkSameThread();
        checkDestroyed();
        return getMemoryUsedSize(runtime);
    }

    public void dumpObjects(File target) {
        checkSameThread();
        checkDestroyed();
        String fileName = null;
        if (target != null && target.exists()) {
            fileName = target.getAbsolutePath();
        }

        dumpObjects(runtime, fileName);
    }

    public JSObjectCreator getCreator() {
        return creator;
    }

    // will use stdout to print.
    public void dumpObjects() {
        dumpObjects(null);
    }

    private long runtime;
    private long context;
    private final long currentThreadId;
    private volatile boolean destroyed = false;
    private final HashMap<Integer, JSCallFunction> callFunctionMap = new HashMap<>();

    private ModuleLoader moduleLoader;
    private JSObject globalObject;
    private final JSObjectCreator creator;
    private final List<JSObject> objectRecords = new ArrayList<>();
    private LeakDetectionListener leakDetectionListener;
    private boolean enableStackTrace = false;

    private QuickJSContext(final JSObjectCreator creator) {
        try {
            // 这里代理一层 creator，用来记录 js 对象.
            this.creator = new JSObjectCreator() {
                @Override
                public JSObject newObject(QuickJSContext c, long pointer) {
                    JSObject o = creator.newObject(c, pointer);
                    if (enableStackTrace) {
                        o.setStackTrace(new Throwable());
                    }
                    objectRecords.add(o);
                    return o;
                }

                @Override
                public JSArray newArray(QuickJSContext c, long pointer) {
                    JSArray o = creator.newArray(c, pointer);
                    if (enableStackTrace) {
                        o.setStackTrace(new Throwable());
                    }
                    objectRecords.add(o);
                    return o;
                }

                @Override
                public JSFunction newFunction(QuickJSContext c, long pointer, long thisPointer, int thisPointerTag) {
                    JSFunction o = creator.newFunction(c, pointer, thisPointer, thisPointerTag);
                    if (enableStackTrace) {
                        o.setStackTrace(new Throwable());
                    }
                    objectRecords.add(o);
                    return o;
                }
            };
            runtime = createRuntime();
            context = createContext(runtime);
            if (context == 0) {
                /* 构造失败：native 层已释放 runtime 和 jniThiz 全局引用，
                 * Java 层必须标记为已销毁，避免 runtime/context 悬空指针被后续调用使用。 */
                destroyed = true;
                runtime = 0;
                throw new QuickJSException("Failed to create QuickJS context (native createContext returned 0)");
            }
            
        } catch (UnsatisfiedLinkError e) {
            throw new QuickJSException("The so library must be initialized before createContext! QuickJSLoader.init should be called on the Android platform. In the JVM, you need to manually call System.loadLibrary");
        }
        currentThreadId = Thread.currentThread().getId();
    }

    public void setEnableStackTrace(boolean enableStackTrace) {
        this.enableStackTrace = enableStackTrace;
    }

    private void checkSameThread() {
        boolean isSameThread = currentThreadId == Thread.currentThread().getId();
        if (!isSameThread) {
            throw new QuickJSException("Must be call same thread in QuickJSContext.create!");
        }
    }

    public long getCurrentThreadId() {
        return currentThreadId;
    }

    public void setModuleLoader(ModuleLoader moduleLoader) {
        checkSameThread();
        checkDestroyed();

        if (moduleLoader == null) {
            throw new NullPointerException("The moduleLoader can not be null!");
        }

        this.moduleLoader = moduleLoader;
    }

    public ModuleLoader getModuleLoader() {
        return moduleLoader;
    }

    private void checkDestroyed() {
        if (destroyed) {
            throw new QuickJSException("Can not called this after QuickJSContext was destroyed!");
        }
    }

    public Object evaluate(String script) {
        return evaluate(script, UNKNOWN_FILE);
    }

    public Object evaluate(String script, String fileName) {
        if (script == null) {
            throw new NullPointerException("Script cannot be null with " + fileName);
        }

        checkSameThread();
        checkDestroyed();
        return evaluate(context, script, fileName);
    }

    public JSObject getGlobalObject() {
        checkSameThread();
        checkDestroyed();

        if (globalObject == null || globalObject.isRefCountZero()) {
            globalObject = getGlobalObject(context);
        }

        return globalObject;
    }

    public void setLeakDetectionListener(LeakDetectionListener leakDetectionListener) {
        this.leakDetectionListener = leakDetectionListener;
    }

    public synchronized void destroy() {
        /* 生命周期幂等：JsLoader.clear()/Activity.onDestroy 等路径可能重复
         * destroy/close；重复调用必须直接返回，不能抛异常打断宿主清理流程。 */
        if (destroyed) return;
        checkSameThread();

        try {
            callFunctionMap.clear();
            releaseObjectRecords();
        } finally {
            objectRecords.clear();
            destroyContext(context);
            destroyed = true;
        }
    }

    public void releaseObjectRecords() {
        releaseObjectRecords(true);
    }

    public void releaseObjectRecords(boolean needRelease) {
        if (destroyed) return;
        // 检测是否有未被释放引用的对象，如果有的话，根据计数释放一下
        JSObject globalObj = getGlobalObject();
        JSFunction format = globalObj != null ? globalObj.getJSFunction("format") : null;
        Iterator<JSObject> objectIterator = objectRecords.iterator();
        while (objectIterator.hasNext()) {
            JSObject object = objectIterator.next();
            // 这里需要过滤掉 getGlobalObject 和 format
            // 1. getGlobalObject 全局对象不会主动释放，引擎销毁会回收
            // 2. format 用来格式化内容，会在迭代完释放掉，这里过滤掉
            if (!object.isRefCountZero() && object != globalObj && object != format) {
                int refCount = object.getRefCount();
                if (leakDetectionListener != null && format != null) {
                    String value = (String) format.call(object);
                    leakDetectionListener.notifyLeakDetected(object, value);
                }

                if (needRelease) {
                    for (int j = 0; j < refCount; j++) {
                        // 这里不能直接调用 object.release 方法，因为 release 里会调用 list.remove 导致并发修改异常
                        object.decrementRefCount();
                        freeValue(context, object.getPointer());
                    }

                    if (object.getRefCount() == 0) {
                        objectIterator.remove();
                    }
                }
            }
        }
        if (format != null) {
            format.release();
        }
    }

    public List<JSObject> getObjectRecords() {
        return objectRecords;
    }

    public String stringify(JSObject jsObj) {
        checkSameThread();
        checkDestroyed();
        return stringify(context, jsObj.getPointer());
    }

    public Object getProperty(JSObject jsObj, String name) {
        checkSameThread();
        checkDestroyed();
        return getProperty(context, jsObj.getPointer(), name);
    }

    public void setProperty(JSObject jsObj, String name, Object value) {
        checkSameThread();
        checkDestroyed();

        if (value instanceof JSCallFunction) {
            // Todo 优化：可以只传 callFunctionId 给到 JNI.
            putCallFunction((JSCallFunction) value);
        }

        setProperty(context, jsObj.getPointer(), name, value);
    }

    private void putCallFunction(JSCallFunction callFunction) {
        int callFunctionId = callFunction.hashCode();
        callFunctionMap.put(callFunctionId, callFunction);
    }

    /**
     * 该方法只提供给 Native 层回调.
     * @param callFunctionId JSCallFunction 对象标识
     */
    public void removeCallFunction(int callFunctionId) {
        callFunctionMap.remove(callFunctionId);
    }

    /**
     * 该方法只提供给 Native 层回调.
     * @param callFunctionId JSCallFunction 对象标识
     * @param args JS 到 Java 的参数映射
     */
    public Object callFunctionBack(int callFunctionId, Object... args) {
        checkSameThread();
        checkDestroyed();

        JSCallFunction callFunction = callFunctionMap.get(callFunctionId);
        if (callFunction == null) {
            throw new QuickJSException("JSCallFunction not found (id=" + callFunctionId + ")");
        }
        Object ret = callFunction.call(args);
        if (ret instanceof JSCallFunction) {
            putCallFunction((JSCallFunction) ret);
        }

        if (ret instanceof JSObject) {
            // 注意：JSObject 对象作为参数返回到️ JavaScript 中，不需要调用 release 方法，
            // JS 引擎会进行 free，但是这里需要手动对 JSObject 对象的计数减一。
            ((JSObject) ret).decrementRefCount();

            if (((JSObject) ret).getRefCount() == 0) {
                objectRecords.remove(((JSObject) ret));
            }
        }

        return ret;
    }

    /**
     * JS 引擎层的对象计数减一。
     */
    public void freeValue(JSObject jsObj) {
        checkSameThread();
        checkDestroyed();

        freeValue(context, jsObj.getPointer());

        // todo 如果计数为 0，从 objectRecords 里移除掉
        if (jsObj.getRefCount() == 0) {
            objectRecords.remove(jsObj);
        }
    }

    /**
     * 释放裸 JSValue 对象引用（仅包内使用：QuickJSFunction 归还其
     * 独立 dup 的 thisPointer）。
     */
    void freeRawPointer(long pointer) {
        checkSameThread();
        checkDestroyed();
        freeValue(context, pointer);
    }

    /**
     * @VisibleForTesting
     * 该方法仅供单元测试使用
     */
    int getCallFunctionMapSize() {
        return callFunctionMap.size();
    }

    /**
     * JS 引擎层的对象计数加一。
     */
    private void dupValue(JSObject jsObj) {
        checkSameThread();
        checkDestroyed();

        dupValue(context, jsObj.getPointer());
    }

    public int length(JSArray jsArray) {
        checkSameThread();
        checkDestroyed();

        // todo 待优化
        if (!isLiveObject(jsArray)) {
            return 0;
        }

        return length(context, jsArray.getPointer());
    }

    public Object get(JSArray jsArray, int index) {
        checkSameThread();
        checkDestroyed();

        return get(context, jsArray.getPointer(), index);
    }

    public void set(JSArray jsArray, Object value, int index) {
        checkSameThread();
        checkDestroyed();

        set(context, jsArray.getPointer(), value, index);
    }

    Object call(JSObject func, long objPointer, int thisPointerTag, Object... args) {
        checkSameThread();
        checkDestroyed();

        for (Object arg : args) {
            if (arg instanceof JSCallFunction) {
                putCallFunction((JSCallFunction) arg);
            }
        }

        return call(context, func.getPointer(), objPointer, thisPointerTag, args);
    }

    /**
     * Automatically manage the release of objects，
     * the hold method is equivalent to call the
     * dupValue and freeDupValue methods with NativeCleaner.
     */
    public void hold(JSObject jsObj) {
        checkSameThread();
        checkDestroyed();

        dupValue(jsObj);
    }

    public JSObject createJSObject() {
        return parseJSON("{}");
    }

    public JSArray createJSArray() {
        return (JSArray) parseJSON("[]");
    }

    /**
     * Use {@link #parse(String)} replace.
     */
    @Deprecated
    public JSObject parseJSON(String json) {
        checkSameThread();
        checkDestroyed();

        Object obj = parseJSON(context, json);
        if (!(obj instanceof JSObject)) {
            throw new QuickJSException("Only parse json with valid format, must be start with '{', if it contains other case, use parse(String) replace.");
        }

        return (JSObject) obj;
    }

    public Object parse(String json) {
        checkSameThread();
        checkDestroyed();
        return parseJSON(context, json);
    }

    public byte[] compile(String script) {
        return compile(script, UNKNOWN_FILE);
    }

    public byte[] compile(String script, String fileName) {
        if (script == null) {
            throw new NullPointerException("Script cannot be null with " + fileName);
        }

        checkSameThread();
        checkDestroyed();

        return compile(context, script, fileName, false);
    }

    public byte[] compileModule(String script) {
        return compileModule(script, UNKNOWN_FILE);
    }

    public byte[] compileModule(String script, String fileName) {
        if (script == null) {
            throw new NullPointerException("Script cannot be null with " + fileName);
        }

        checkSameThread();
        checkDestroyed();

        return compile(context, script, fileName, true);
    }

    public Object execute(byte[] code) {
        if (code == null) {
            throw new NullPointerException("Bytecode cannot be null");
        }

        checkSameThread();
        checkDestroyed();

        return execute(context, code);
    }

    public Object evaluateModule(String script, String moduleName) {
        if (script == null) {
            throw new NullPointerException("Script cannot be null with " + moduleName);
        }

        checkSameThread();
        checkDestroyed();
        return evaluateModule(context, script, moduleName);
    }

    public Object evaluateModule(String script) {
        return evaluateModule(script, UNKNOWN_FILE);
    }

    /**
     * 请求中断当前正在执行的 JS 脚本。
     * <p>
     * 可从任意线程调用，包括非创建线程。native 层通过原子存活标志
     * 检测 wrapper 是否已进入析构，若已销毁则安全返回（no-op），
     * 不会触发未定义行为。仅设置 native 中断标志，不直接访问
     * QuickJS context 或调用任何 JS 执行函数。
     * <p>
     * 中断后，正在执行的 JS（包括 evaluate、execute、evaluateModule、call
     * 及其触发的 pending job）将抛出 {@link QuickJSInterruptedException}。
     */
    public void interruptEvaluation() {
        interruptEvaluation(context);
    }

    /**
     * 设置下一次 JS 执行的超时时间（毫秒）。
     * <p>
     * 仅在创建线程调用。超时在下一次 evaluate/execute/evaluateModule/call
     * 开始时生效（通过 prepareExecution），对当前正在执行的脚本无影响。
     *
     * @param timeoutMs 超时毫秒数，&lt;= 0 表示禁用超时
     */
    public void setEvaluationTimeout(long timeoutMs) {
        checkSameThread();
        checkDestroyed();
        setEvaluationTimeout(context, timeoutMs);
    }

    public void throwJSException(String error) {
        // throw $error;
        String errorScript = "throw " + "\"" + error + "\"" + ";";
        evaluate(errorScript);
    }

    public Object getOwnPropertyNames(JSObject object) {
        checkSameThread();
        checkDestroyed();
        return getOwnPropertyNames(context, object.getPointer());
    }
    public boolean contains(JSObject jsObj, String key) {
        checkSameThread();
        checkDestroyed();
        return contains(context, jsObj.getPointer(), key);
    }

    public String[] getKeys(JSObject jsObj) {
        checkSameThread();
        checkDestroyed();
        return getKeys(context, jsObj.getPointer());
    }


    public void arrayAdd(JSObject jsObj, Object value) {
        checkSameThread();
        checkDestroyed();
        arrayAdd(context, jsObj.getPointer(), value);
    }

    // runtime
    private native long createRuntime();
    private native void setMaxStackSize(long runtime, int size); // The default is 1024 * 256, and 0 means unlimited.
    private native boolean isLiveObject(long runtime, long objValue);
    private native void runGC(long runtime);
    private native void setMemoryLimit(long runtime, int size);
    private native void dumpMemoryUsage(long runtime, String fileName);
    private native void dumpObjects(long runtime, String fileName);
    private native long getMemoryUsedSize(long runtime);

    // context
    private native long createContext(long runtime);
    private native Object evaluate(long context, String script, String fileName);
    private native Object evaluateModule(long context, String script, String fileName);
    private native JSObject getGlobalObject(long context);
    private native Object call(long context, long func, long thisObj, int thisObjTag, Object[] args);
    private native Object getProperty(long context, long objValue, String name);
    private native void setProperty(long context, long objValue, String name, Object value);
    private native String stringify(long context, long objValue);
    private native int length(long context, long objValue);
    private native Object get(long context, long objValue, int index);
    private native void set(long context, long objValue, Object value, int index);
    private native void freeValue(long context, long objValue);
    private native void dupValue(long context, long objValue);
    private native void freeDupValue(long context, long objValue);
    private native Object parseJSON(long context, String json);
    private native byte[] compile(long context, String sourceCode, String fileName, boolean isModule); // Bytecode compile
    private native Object execute(long context, byte[] bytecode); // Bytecode execute
    private native Object getOwnPropertyNames(long context, long objValue);

    private native boolean contains(long context, long objValue, String key);
    private native String[] getKeys(long context, long objValue);

    private native void arrayAdd(long context, long objValue, Object value);
    // execution control
    private native void interruptEvaluation(long context);
    private native void setEvaluationTimeout(long context, long timeoutMs);

    // destroy context and runtime
    private native void destroyContext(long context);
}
